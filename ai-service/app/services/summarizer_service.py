from __future__ import annotations

import re

from app.prompts.templates import (
    SUMMARIZE_SYSTEM_PROMPT,
    build_summarize_user_prompt,
)
from app.schemas import (
    CitationItem,
    SummarizeRequest,
    SummarizeResponse,
    SummaryLength,
)
from app.services.chunking import clean_html_and_normalize_text, normalize_article_for_rag
from app.services.evaluation import evaluate_rag_response
from app.services.gemini_client import (
    GeminiBackend,
    GeminiError,
)

_SENTENCE_RE = re.compile(r"(?<=[.!?])\s+")


def _build_extractive_bullets(
    title: str,
    description: str,
    content: str,
    summary_length: SummaryLength,
) -> tuple[list[str], str]:
    target_count = 5 if summary_length == "detailed" else 3
    max_chars = 140 if summary_length == "short" else 260

    raw_sentences: list[str] = []
    for block in (description, content):
        for sent in _SENTENCE_RE.split(block or ""):
            trimmed = sent.strip()
            if len(trimmed) >= 15 and trimmed.lower() != title.lower():
                if trimmed not in raw_sentences:
                    raw_sentences.append(trimmed)

    bullets: list[str] = []
    for sent in raw_sentences[:target_count]:
        clipped = sent if len(sent) <= max_chars else sent[: max_chars - 3].rstrip() + "..."
        bullets.append(clipped)

    if not bullets:
        if description:
            bullets = [description[:max_chars]]
        elif title:
            bullets = [f"Headline reported: {title}"]

    summary_text = " ".join(bullets[:2]).strip() or title
    return bullets, summary_text


class SummarizerService:
    """Gemini-powered article summarizer with safe extractive fallback."""

    def __init__(self, *, gemini: GeminiBackend, max_context_chars: int = 8000) -> None:
        self._gemini = gemini
        self._max_context_chars = max_context_chars

    async def summarize(self, request: SummarizeRequest) -> SummarizeResponse:
        normalized = normalize_article_for_rag(request.article)
        source_name = clean_html_and_normalize_text(request.article.source) or "Unknown Source"
        citation = CitationItem(
            articleId=request.article.id,
            title=normalized.title or request.article.title,
            source=source_name,
            url=request.article.url,
            publishedAt=request.article.publishedAt,
            category=clean_html_and_normalize_text(request.article.category) or "Global",
            snippet=(normalized.description or normalized.content or normalized.title)[:240],
        )

        body_len = len(normalized.description) + len(normalized.content)
        if body_len < 35:
            bullets, summary_text = _build_extractive_bullets(
                normalized.title,
                normalized.description,
                normalized.content,
                request.summaryLength,
            )
            evaluation = evaluate_rag_response(
                answer_text=summary_text,
                source_text=normalized.combined_text,
                hits=[],
                citations=[citation],
                context_chars=len(normalized.combined_text),
            )
            return SummarizeResponse(
                articleId=request.article.id,
                bullets=bullets,
                summary=summary_text,
                summaryLength=request.summaryLength,
                mode="extractive-fallback",
                isFallback=True,
                hasFullContent=normalized.has_full_content,
                limitations=normalized.limitations
                or "Article text is too short for full AI summarization.",
                disclaimer=(
                    "Extractive fallback used because the news feed provided insufficient article body text."
                ),
                citations=[citation],
                evaluation=evaluation,
            )

        context_text = normalized.combined_text[: self._max_context_chars]
        user_prompt = build_summarize_user_prompt(
            title=normalized.title,
            source=source_name,
            context_text=context_text,
            summary_length=request.summaryLength,
        )

        try:
            parsed = await self._gemini.generate_json(
                system_instruction=SUMMARIZE_SYSTEM_PROMPT,
                user_prompt=user_prompt,
            )
            raw_bullets = parsed.get("bullets")
            if not isinstance(raw_bullets, list):
                raise ValueError("Missing bullets list in Gemini summary payload.")

            clean_bullets = [
                clean_html_and_normalize_text(str(item))
                for item in raw_bullets
                if isinstance(item, str) and clean_html_and_normalize_text(str(item))
            ]
            max_bullets = 5 if request.summaryLength == "detailed" else 3
            clean_bullets = clean_bullets[:max_bullets]
            if not clean_bullets:
                raise ValueError("Empty bullets list in Gemini summary payload.")

            summary_raw = parsed.get("summary")
            summary_text = (
                clean_html_and_normalize_text(str(summary_raw))
                if isinstance(summary_raw, str)
                else ""
            ) or " ".join(clean_bullets[:2])

            evaluation = evaluate_rag_response(
                answer_text=f"{summary_text}\n" + "\n".join(clean_bullets),
                source_text=context_text,
                hits=[],
                citations=[citation],
                context_chars=len(context_text),
            )

            return SummarizeResponse(
                articleId=request.article.id,
                bullets=clean_bullets,
                summary=summary_text,
                summaryLength=request.summaryLength,
                mode="gemini",
                isFallback=False,
                hasFullContent=normalized.has_full_content,
                limitations=normalized.limitations,
                disclaimer=(
                    "Generated by Gemini strictly from the article text."
                    if normalized.has_full_content
                    else "Generated by Gemini from the publisher preview text available in the feed."
                ),
                citations=[citation],
                evaluation=evaluation,
            )
        except (GeminiError, ValueError) as exc:
            bullets, summary_text = _build_extractive_bullets(
                normalized.title,
                normalized.description,
                normalized.content,
                request.summaryLength,
            )
            evaluation = evaluate_rag_response(
                answer_text=summary_text,
                source_text=context_text,
                hits=[],
                citations=[citation],
                context_chars=len(context_text),
            )
            return SummarizeResponse(
                articleId=request.article.id,
                bullets=bullets,
                summary=summary_text,
                summaryLength=request.summaryLength,
                mode="extractive-fallback",
                isFallback=True,
                hasFullContent=normalized.has_full_content,
                limitations=normalized.limitations,
                disclaimer=f"Extractive fallback used strictly from article text ({exc}).",
                citations=[citation],
                evaluation=evaluation,
            )
