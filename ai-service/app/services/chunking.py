from __future__ import annotations

import hashlib
import re
from dataclasses import dataclass

from bs4 import BeautifulSoup

from app.schemas import ArticleInput

_TRUNCATION_MARKER_RE = re.compile(r"\[\+\d+\s+chars\]", re.IGNORECASE)
_WHITESPACE_RE = re.compile(r"[ \t\r\f\v]+")
_MULTI_NEWLINE_RE = re.compile(r"\n{3,}")
_SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9\"'])")


@dataclass(frozen=True)
class NormalizedArticleContent:
    article_id: str
    title: str
    description: str
    content: str
    combined_text: str
    content_hash: str
    has_full_content: bool
    limitations: str | None


@dataclass(frozen=True)
class ArticleChunk:
    chunk_id: str
    article_id: str
    chunk_index: int
    text: str
    content_hash: str
    metadata: dict[str, str | int | bool]


def clean_html_and_normalize_text(raw: str | None) -> str:
    """Strip HTML tags safely, remove GNews truncation markers, and normalize whitespace."""
    if not raw:
        return ""

    text = raw
    if "<" in text and ">" in text:
        soup = BeautifulSoup(text, "html.parser")
        for tag in soup(["script", "style", "noscript"]):
            tag.decompose()
        for block in soup.find_all(
            ["p", "div", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "blockquote", "tr"]
        ):
            block.insert_after("\n")
        text = soup.get_text()

    text = _TRUNCATION_MARKER_RE.sub("", text)
    lines: list[str] = []
    seen_lines: set[str] = set()
    for line in text.splitlines():
        normalized = _WHITESPACE_RE.sub(" ", line).strip()
        if not normalized:
            continue
        dedup_key = normalized.lower()
        if dedup_key in seen_lines:
            continue
        seen_lines.add(dedup_key)
        lines.append(normalized)

    joined = "\n".join(lines)
    return _MULTI_NEWLINE_RE.sub("\n\n", joined).strip()


def compute_content_hash(text: str) -> str:
    return hashlib.sha256(text.encode("utf-8")).hexdigest()[:24]


def build_chunk_id(article_id: str, chunk_index: int) -> str:
    return f"{article_id}::chunk::{chunk_index:04d}"


def normalize_article_for_rag(article: ArticleInput) -> NormalizedArticleContent:
    """Build clean canonical text from an ArticleInput and flag limited feed previews."""
    title = clean_html_and_normalize_text(article.title)
    description = clean_html_and_normalize_text(article.description)
    content = clean_html_and_normalize_text(article.content)

    # Deduplicate when description and content overlap
    parts: list[str] = []
    if title:
        parts.append(f"Title: {title}")

    if description and description.lower() not in content.lower():
        parts.append(f"Summary: {description}")

    if content:
        parts.append(f"Body: {content}")
    elif description and description.lower() in content.lower():
        pass

    combined_text = "\n\n".join(parts).strip()
    body_chars = len(content) + (len(description) if description not in content else 0)
    inferred_full = bool(article.hasFullContent) and body_chars >= 450

    limitations: str | None = None
    if body_chars < 60:
        limitations = (
            "Only headline/minimal text is available from the news feed; full article body is not present."
        )
    elif not inferred_full:
        limitations = (
            "External news feeds provide a truncated preview rather than the full publisher article."
        )

    return NormalizedArticleContent(
        article_id=article.id,
        title=title,
        description=description,
        content=content,
        combined_text=combined_text,
        content_hash=compute_content_hash(
            f"{title}|{description}|{content}|{article.source}|{article.category}|{article.publishedAt}"
        ),
        has_full_content=inferred_full,
        limitations=limitations,
    )


def split_text_into_chunks(
    text: str,
    chunk_size_chars: int = 900,
    chunk_overlap_chars: int = 150,
) -> list[str]:
    """Split normalized text into meaningful overlapping chunks with sentence boundary awareness."""
    clean = (text or "").strip()
    if not clean:
        return []

    if len(clean) <= chunk_size_chars:
        return [clean]

    sentences = [s.strip() for s in _SENTENCE_SPLIT_RE.split(clean) if s.strip()]
    if not sentences:
        sentences = [clean]

    # Expand any oversized single sentence by word boundaries
    segments: list[str] = []
    for sentence in sentences:
        if len(sentence) <= chunk_size_chars:
            segments.append(sentence)
        else:
            words = sentence.split(" ")
            current_words: list[str] = []
            current_len = 0
            for word in words:
                added_len = len(word) + (1 if current_words else 0)
                if current_words and current_len + added_len > chunk_size_chars:
                    segments.append(" ".join(current_words))
                    current_words = [word]
                    current_len = len(word)
                else:
                    current_words.append(word)
                    current_len += added_len
            if current_words:
                segments.append(" ".join(current_words))

    chunks: list[str] = []
    current: list[str] = []
    current_len = 0

    for seg in segments:
        sep_len = 1 if current else 0
        if current and current_len + sep_len + len(seg) > chunk_size_chars:
            chunks.append(" ".join(current).strip())

            # Carry trailing segments up to chunk_overlap_chars
            if chunk_overlap_chars > 0:
                overlap_segs: list[str] = []
                overlap_len = 0
                for prev_seg in reversed(current):
                    extra = len(prev_seg) + (1 if overlap_segs else 0)
                    if overlap_segs and overlap_len + extra > chunk_overlap_chars:
                        break
                    if overlap_len + extra > chunk_size_chars - 50:
                        break
                    overlap_segs.insert(0, prev_seg)
                    overlap_len += extra
                current = overlap_segs
                current_len = sum(len(s) for s in current) + max(0, len(current) - 1)
            else:
                current = []
                current_len = 0

        current.append(seg)
        current_len += (1 if len(current) > 1 else 0) + len(seg)

    if current:
        final_chunk = " ".join(current).strip()
        if final_chunk and (not chunks or final_chunk != chunks[-1]):
            chunks.append(final_chunk)

    return chunks


def build_article_chunks(
    article: ArticleInput,
    chunk_size_chars: int = 900,
    chunk_overlap_chars: int = 150,
) -> tuple[NormalizedArticleContent, list[ArticleChunk]]:
    normalized = normalize_article_for_rag(article)
    chunk_texts = split_text_into_chunks(
        normalized.combined_text,
        chunk_size_chars=chunk_size_chars,
        chunk_overlap_chars=chunk_overlap_chars,
    )

    chunks: list[ArticleChunk] = []
    for idx, chunk_text in enumerate(chunk_texts):
        chunk_id = build_chunk_id(article.id, idx)
        chunks.append(
            ArticleChunk(
                chunk_id=chunk_id,
                article_id=article.id,
                chunk_index=idx,
                text=chunk_text,
                content_hash=normalized.content_hash,
                metadata={
                    "article_id": article.id,
                    "title": normalized.title,
                    "url": article.url,
                    "source": clean_html_and_normalize_text(article.source) or "Unknown Source",
                    "author": clean_html_and_normalize_text(article.author)
                    or (clean_html_and_normalize_text(article.source) or "Staff"),
                    "category": clean_html_and_normalize_text(article.category) or "Global",
                    "published_at": article.publishedAt or "",
                    "image_url": article.imageUrl or "",
                    "description": normalized.description[:1000],
                    "has_full_content": normalized.has_full_content,
                    "chunk_index": idx,
                    "content_hash": normalized.content_hash,
                },
            )
        )

    return normalized, chunks
