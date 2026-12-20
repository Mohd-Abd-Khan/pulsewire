from __future__ import annotations

from dataclasses import dataclass

from app.schemas import ArticleInput, CitationItem
from app.services.embeddings import EmbeddingBackend
from app.services.vector_store import StoredChunkHit, VectorRepository


@dataclass(frozen=True)
class RetrievedContext:
    hits: list[StoredChunkHit]
    articles: list[ArticleInput]
    citations: list[CitationItem]
    context_text: str
    context_chars: int


class RetrievalService:
    """Semantic retriever with metadata isolation, similarity filtering, deduplication, and token budgets."""

    def __init__(
        self,
        embedding_service: EmbeddingBackend,
        vector_repo: VectorRepository,
        default_top_k: int = 6,
        min_relevance_score: float = 0.25,
        max_context_chars: int = 8000,
    ) -> None:
        self._embeddings = embedding_service
        self._repo = vector_repo
        self._default_top_k = default_top_k
        self._min_relevance_score = min_relevance_score
        self._max_context_chars = max_context_chars

    def retrieve(
        self,
        query: str,
        *,
        top_k: int | None = None,
        article_id: str | None = None,
        category: str | None = None,
        min_relevance_score: float | None = None,
        max_chunks_per_article: int = 2,
    ) -> RetrievedContext:
        effective_k = max(1, top_k or self._default_top_k)
        threshold = (
            self._min_relevance_score
            if min_relevance_score is None
            else min_relevance_score
        )
        # Over-fetch moderately so duplicate-text/per-article diversity filters still yield top_k
        fetch_k = max(effective_k * 3, effective_k)
        query_vector = self._embeddings.embed_query(query)
        raw_hits = self._repo.query_similar(
            query_embedding=query_vector,
            top_k=fetch_k,
            article_id=article_id,
            category=category,
        )

        selected_hits: list[StoredChunkHit] = []
        seen_texts: set[str] = set()
        chunks_per_article: dict[str, int] = {}
        context_blocks: list[str] = []
        context_chars = 0

        for hit in sorted(raw_hits, key=lambda h: h.similarity_score, reverse=True):
            if hit.similarity_score < threshold:
                continue

            hit_article_id = str(hit.metadata.get("article_id") or "")
            if article_id and hit_article_id != article_id:
                continue

            norm_text = " ".join(hit.text.split()).lower()
            if not norm_text or norm_text in seen_texts:
                continue

            count_for_article = chunks_per_article.get(hit_article_id, 0)
            if not article_id and count_for_article >= max_chunks_per_article:
                continue

            block = (
                f"[Source {len(selected_hits) + 1}] "
                f"Title: {hit.metadata.get('title', 'Untitled')} | "
                f"Publisher: {hit.metadata.get('source', 'Unknown')} | "
                f"Published: {hit.metadata.get('published_at', '')} | "
                f"URL: {hit.metadata.get('url', '')}\n"
                f"Excerpt: {hit.text}"
            )
            if context_chars + len(block) > self._max_context_chars and selected_hits:
                break

            selected_hits.append(hit)
            seen_texts.add(norm_text)
            chunks_per_article[hit_article_id] = count_for_article + 1
            context_blocks.append(block)
            context_chars += len(block) + 2

            if len(selected_hits) >= effective_k:
                break

        articles_by_id: dict[str, ArticleInput] = {}
        citations_by_id: dict[str, CitationItem] = {}

        for hit in selected_hits:
            meta = hit.metadata
            art_id = str(meta.get("article_id") or "")
            url = str(meta.get("url") or "")
            title = str(meta.get("title") or "Untitled Article")
            source = str(meta.get("source") or "Unknown Source")
            category_val = str(meta.get("category") or "Global")
            published_at = str(meta.get("published_at") or "")

            if art_id and art_id not in citations_by_id:
                citations_by_id[art_id] = CitationItem(
                    articleId=art_id,
                    title=title,
                    source=source,
                    url=url,
                    publishedAt=published_at,
                    category=category_val,
                    snippet=hit.text[:240],
                    relevanceScore=hit.similarity_score,
                )

            if art_id and art_id not in articles_by_id and url:
                try:
                    articles_by_id[art_id] = ArticleInput(
                        id=art_id,
                        title=title,
                        description=str(meta.get("description") or hit.text[:300]),
                        content=hit.text,
                        imageUrl=str(meta.get("image_url") or "") or None,
                        source=source,
                        author=str(meta.get("author") or source),
                        publishedAt=published_at,
                        category=category_val,
                        url=url,
                        hasFullContent=bool(meta.get("has_full_content", False)),
                    )
                except ValueError:
                    # Skip reconstructing ArticleInput if stored URL fails validation
                    pass

        return RetrievedContext(
            hits=selected_hits,
            articles=list(articles_by_id.values()),
            citations=list(citations_by_id.values()),
            context_text="\n\n".join(context_blocks),
            context_chars=context_chars,
        )
