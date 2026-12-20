from __future__ import annotations

import re
from typing import Literal

from app.prompts.templates import (
    ASK_ARTICLE_SYSTEM_PROMPT,
    DISCOVER_SYSTEM_PROMPT,
    build_ask_article_user_prompt,
    build_discover_user_prompt,
)
from app.schemas import (
    AskArticleRequest,
    AskArticleResponse,
    CitationItem,
    DiscoverRequest,
    DiscoverResponse,
)
from app.services.chunking import clean_html_and_normalize_text, normalize_article_for_rag
from app.services.evaluation import evaluate_rag_response
from app.services.gemini_client import GeminiBackend
from app.services.ingestion import ArticleIngestionService
from app.services.retrieval import RetrievalService
from app.services.vector_store import StoredChunkHit

_KEYWORD_RE = re.compile(r"[a-zA-Z0-9]{3,}")
_QUERY_STOPWORDS = {
    "what",
    "when",
    "where",
    "which",
    "who",
    "show",
    "find",
    "recent",
    "latest",
    "news",
    "about",
    "updates",
    "articles",
    "headlines",
    "stories",
    "tell",
    "give",
    "with",
    "from",
    "that",
    "this",
    "have",
}

_CATEGORY_HINTS: dict[str, tuple[str, ...]] = {
    "Tech": ("tech", "technology", "ai", "artificial intelligence", "software", "chip", "cloud", "cyber"),
    "Finance": ("finance", "financial", "market", "markets", "stock", "stocks", "economy", "inflation", "bank"),
    "Sports": ("sport", "sports", "football", "soccer", "cricket", "nba", "tennis", "olympics"),
    "Global": ("global", "world", "international", "geopolitics", "climate", "summit", "europe", "asia"),
}

_INSUFFICIENT_MARKERS = (
    "does not contain enough information",
    "not contain enough information",
    "does not contain information",
    "there is no information",
    "not mentioned in the provided",
    "not provide enough information",
    "cannot be determined from the provided",
    "insufficient evidence",
    "no information in the retrieved",
)


def extract_query_keywords(query: str) -> list[str]:
    seen: set[str] = set()
    keywords: list[str] = []
    for token in _KEYWORD_RE.findall((query or "").lower()):
        if token in _QUERY_STOPWORDS or token in seen:
            continue
        seen.add(token)
        keywords.append(token)
    return keywords[:8]


def infer_category_from_query(query: str) -> str | None:
    lowered = f" {(query or '').lower()} "
    for category, hints in _CATEGORY_HINTS.items():
        for hint in hints:
            if f" {hint} " in lowered or hint in lowered and " " in hint:
                return category
    return None


def _looks_like_insufficient_answer(text: str) -> bool:
    lowered = (text or "").lower()
    return any(marker in lowered for marker in _INSUFFICIENT_MARKERS)


class RagIntelligenceService:
    """Orchestrates grounded Ask-the-Article and multi-article Discover RAG flows."""

    def __init__(
        self,
        *,
        gemini: GeminiBackend,
        ingestion: ArticleIngestionService,
        retrieval: RetrievalService,
        direct_context_max_chars: int = 1800,
        rag_max_context_chars: int = 8000,
    ) -> None:
        self._gemini = gemini
        self._ingestion = ingestion
        self._retrieval = retrieval
        self._direct_context_max_chars = direct_context_max_chars
        self._rag_max_context_chars = rag_max_context_chars

    async def ask_article(self, request: AskArticleRequest) -> AskArticleResponse:
        normalized = normalize_article_for_rag(request.article)
        base_citation = CitationItem(
            articleId=request.article.id,
            title=normalized.title or request.article.title,
            source=clean_html_and_normalize_text(request.article.source) or "Unknown Source",
            url=request.article.url,
            publishedAt=request.article.publishedAt,
            category=clean_html_and_normalize_text(request.article.category) or "Global",
            snippet=(normalized.description or normalized.content or normalized.title)[:240],
        )

        # Insufficient text check (empty or only tiny fragment)
        if len(normalized.combined_text) < 30:
            answer = (
                "The available article text does not contain enough information to answer "
                "your question reliably. Open the full story at the original publisher."
            )
            evaluation = evaluate_rag_response(
                answer_text=answer,
                source_text=normalized.combined_text,
                hits=[],
                citations=[base_citation],
                user_query=request.question,
                context_chars=len(normalized.combined_text),
            )
            return AskArticleResponse(
                articleId=request.article.id,
                question=request.question,
                answer=answer,
                grounded=True,
                insufficientEvidence=True,
                mode="insufficient-context",
                retrievalMode="insufficient-context",
                citations=[base_citation],
                hasFullContent=normalized.has_full_content,
                limitations=normalized.limitations,
                disclaimer="Grounded strictly in available normalized article content.",
                evaluation=evaluation,
            )

        use_direct = len(normalized.combined_text) <= self._direct_context_max_chars
        hits: list[StoredChunkHit] = []
        retrieval_mode: Literal["direct-context", "article-rag"]

        if use_direct:
            context_text = normalized.combined_text[: self._rag_max_context_chars]
            retrieval_mode = "direct-context"
            citations = [base_citation]
            mode = "gemini-direct"
        else:
            # Long article: index into ChromaDB and retrieve strictly isolated article chunks
            self._ingestion.ingest_articles([request.article])
            retrieved = self._retrieval.retrieve(
                request.question,
                top_k=request.topK,
                article_id=request.article.id,
                min_relevance_score=-1.0,
            )
            hits = retrieved.hits
            if retrieved.context_text:
                context_text = (
                    f"Title: {normalized.title}\n"
                    f"Summary: {normalized.description}\n\n"
                    f"{retrieved.context_text}"
                )[: self._rag_max_context_chars]
                citations = retrieved.citations or [base_citation]
            else:
                context_text = normalized.combined_text[: self._rag_max_context_chars]
                citations = [base_citation]
            retrieval_mode = "article-rag"
            mode = "gemini-rag"

        user_prompt = build_ask_article_user_prompt(
            question=request.question,
            title=normalized.title,
            source=base_citation.source,
            url=request.article.url,
            context_text=context_text,
        )

        answer = await self._gemini.generate_text(
            system_instruction=ASK_ARTICLE_SYSTEM_PROMPT,
            user_prompt=user_prompt,
        )
        insufficient = _looks_like_insufficient_answer(answer)

        evaluation = evaluate_rag_response(
            answer_text=answer,
            source_text=context_text,
            hits=hits,
            citations=citations,
            user_query=request.question,
            context_chars=len(context_text),
        )

        return AskArticleResponse(
            articleId=request.article.id,
            question=request.question,
            answer=answer,
            grounded=True,
            insufficientEvidence=insufficient,
            mode=mode,
            retrievalMode=retrieval_mode,
            citations=citations,
            hasFullContent=normalized.has_full_content,
            limitations=normalized.limitations,
            disclaimer=(
                "Answer generated by Gemini strictly from the selected article's available text."
                if normalized.has_full_content
                else "Answer generated by Gemini strictly from the publisher preview text available in the news feed."
            ),
            evaluation=evaluation,
        )

    async def discover_news(self, request: DiscoverRequest) -> DiscoverResponse:
        if request.seedArticles:
            self._ingestion.ingest_articles(request.seedArticles)

        keywords = extract_query_keywords(request.query)
        inferred_category = infer_category_from_query(request.query)
        active_category_filter = request.category
        interpreted_category = request.category or inferred_category

        retrieved = self._retrieval.retrieve(
            request.query,
            top_k=request.limit,
            category=active_category_filter,
            max_chunks_per_article=2,
        )

        if not retrieved.hits:
            insufficient_msg = (
                "Insufficient indexed coverage: no matching articles met the relevance threshold "
                "for your query in the current knowledge corpus."
            )
            evaluation = evaluate_rag_response(
                answer_text=insufficient_msg,
                source_text="",
                hits=[],
                citations=[],
                user_query=request.query,
                context_chars=0,
            )
            return DiscoverResponse(
                query=request.query,
                answer=insufficient_msg,
                explanation=insufficient_msg,
                interpretedCategory=interpreted_category,
                extractedKeywords=keywords,
                searchQueryUsed=" ".join(keywords) if keywords else request.query,
                articles=[],
                citations=[],
                insufficientEvidence=True,
                totalResults=0,
                provider="gemini-rag",
                mode="gemini-rag-insufficient",
                evaluation=evaluation,
            )

        user_prompt = build_discover_user_prompt(
            query=request.query,
            context_text=retrieved.context_text,
        )
        answer = await self._gemini.generate_text(
            system_instruction=DISCOVER_SYSTEM_PROMPT,
            user_prompt=user_prompt,
        )
        insufficient = _looks_like_insufficient_answer(answer)

        evaluation = evaluate_rag_response(
            answer_text=answer,
            source_text=retrieved.context_text,
            hits=retrieved.hits,
            citations=retrieved.citations,
            user_query=request.query,
            context_chars=retrieved.context_chars,
        )

        return DiscoverResponse(
            query=request.query,
            answer=answer,
            explanation=answer,
            interpretedCategory=interpreted_category,
            extractedKeywords=keywords,
            searchQueryUsed=" ".join(keywords) if keywords else request.query,
            articles=retrieved.articles,
            citations=retrieved.citations,
            insufficientEvidence=insufficient,
            totalResults=len(retrieved.articles),
            provider="gemini-rag",
            mode="gemini-rag",
            evaluation=evaluation,
        )
