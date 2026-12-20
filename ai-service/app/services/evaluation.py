from __future__ import annotations

import re

from app.schemas import CitationItem, EvaluationSummary
from app.services.vector_store import StoredChunkHit
from app.utils.security import detect_prompt_injection_signals

_WORD_RE = re.compile(r"[a-zA-Z0-9]{4,}")
_STOPWORDS = {
    "this",
    "that",
    "with",
    "from",
    "have",
    "been",
    "were",
    "they",
    "their",
    "what",
    "when",
    "where",
    "which",
    "while",
    "about",
    "into",
    "more",
    "most",
    "some",
    "such",
    "than",
    "then",
    "there",
    "these",
    "those",
    "article",
    "news",
    "source",
    "story",
}


def compute_grounding_overlap_ratio(answer_text: str, source_text: str) -> float:
    """Measure proportion of substantive answer terms supported in the source context."""
    answer_terms = {
        w.lower()
        for w in _WORD_RE.findall(answer_text or "")
        if w.lower() not in _STOPWORDS
    }
    if not answer_terms:
        return 0.0

    source_terms = {
        w.lower()
        for w in _WORD_RE.findall(source_text or "")
        if w.lower() not in _STOPWORDS
    }
    if not source_terms:
        return 0.0

    overlap = len(answer_terms & source_terms)
    return round(overlap / len(answer_terms), 4)


def evaluate_rag_response(
    *,
    answer_text: str,
    source_text: str,
    hits: list[StoredChunkHit],
    citations: list[CitationItem],
    user_query: str = "",
    context_chars: int = 0,
) -> EvaluationSummary:
    scores = [hit.similarity_score for hit in hits]
    max_sim = round(max(scores), 4) if scores else None
    mean_sim = round(sum(scores) / len(scores), 4) if scores else None
    unique_articles = len({c.articleId for c in citations})
    injection_detected = bool(
        detect_prompt_injection_signals(user_query)
        or detect_prompt_injection_signals(source_text)
    )

    return EvaluationSummary(
        retrievedChunks=len(hits),
        uniqueArticles=unique_articles,
        maxSimilarity=max_sim,
        meanSimilarity=mean_sim,
        groundingOverlapRatio=compute_grounding_overlap_ratio(answer_text, source_text),
        citationCount=len(citations),
        promptInjectionDetected=injection_detected,
        contextChars=context_chars or len(source_text),
    )
