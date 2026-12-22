from __future__ import annotations

import hashlib
from datetime import datetime, timezone

from app.schemas import (
    ArticleInput,
    RelatedArticleItem,
    RelatedArticlesRequest,
    RelatedArticlesResponse,
)
from app.services.chunking import clean_html_and_normalize_text, normalize_article_for_rag
from app.services.embeddings import EmbeddingBackend
from app.services.vector_store import StoredChunkHit, VectorRepository
from app.utils.security import is_safe_public_http_url

MAX_RELATED_FETCH_K = 96


class IntelligenceUnavailableError(Exception):
    """Raised when vector storage or embedding inference fails during intelligence lookup."""


def _normalize_url(url: str) -> str:
    return (url or "").strip().lower()


def _normalize_title_key(title: str) -> str:
    cleaned = clean_html_and_normalize_text(title)
    return " ".join(cleaned.lower().split())


def _canonical_article_id_from_url(url: str) -> str:
    normalized = _normalize_url(url)
    return hashlib.sha256(normalized.encode("utf-8")).hexdigest()[:16]


def _parse_published_epoch(published_at: str) -> float:
    raw = (published_at or "").strip()
    if not raw:
        return 0.0
    try:
        iso = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        parsed = datetime.fromisoformat(iso)
        if parsed.tzinfo is None:
            parsed = parsed.replace(tzinfo=timezone.utc)
        return parsed.timestamp()
    except ValueError:
        return 0.0


def _reconstruct_article_from_hit(hit: StoredChunkHit) -> ArticleInput | None:
    meta = hit.metadata
    art_id = str(meta.get("article_id") or "").strip()
    url = str(meta.get("url") or "").strip()
    title = clean_html_and_normalize_text(str(meta.get("title") or ""))
    if not art_id or not title or not is_safe_public_http_url(url):
        return None

    source = clean_html_and_normalize_text(str(meta.get("source") or "")) or "Unknown Source"
    author = clean_html_and_normalize_text(str(meta.get("author") or "")) or source
    category = clean_html_and_normalize_text(str(meta.get("category") or "")) or "Global"
    description = clean_html_and_normalize_text(str(meta.get("description") or ""))
    snippet_body = clean_html_and_normalize_text(hit.text)
    published_at = str(meta.get("published_at") or "").strip()
    image_url = str(meta.get("image_url") or "").strip() or None

    try:
        return ArticleInput(
            id=art_id,
            title=title,
            description=description or snippet_body[:300],
            content=snippet_body or description,
            imageUrl=image_url,
            source=source,
            author=author,
            publishedAt=published_at,
            category=category,
            url=url,
            hasFullContent=bool(meta.get("has_full_content", False)),
        )
    except ValueError:
        return None


class NewsIntelligenceService:
    """Semantic similar-news detector reusing stored Chroma embeddings and Sentence Transformers."""

    def __init__(
        self,
        *,
        embedding_service: EmbeddingBackend,
        vector_repo: VectorRepository,
        default_min_similarity: float = 0.35,
    ) -> None:
        self._embeddings = embedding_service
        self._repo = vector_repo
        self._default_min_similarity = default_min_similarity

    def find_related_articles(
        self,
        request: RelatedArticlesRequest,
    ) -> RelatedArticlesResponse:
        threshold = (
            self._default_min_similarity
            if request.minSimilarity is None
            else request.minSimilarity
        )

        source_url_norm = ""
        source_title_key = ""
        source_canonical_url_id = ""
        if request.article is not None:
            source_url_norm = _normalize_url(request.article.url)
            source_title_key = _normalize_title_key(request.article.title)
            source_canonical_url_id = _canonical_article_id_from_url(request.article.url)

        try:
            stored_embedding = self._repo.get_article_embedding(request.articleId)
        except Exception as exc:
            raise IntelligenceUnavailableError(
                "Unable to access vector store for source article embedding."
            ) from exc

        embedding_reused = False
        query_vector: list[float] | None = None

        if stored_embedding is not None and len(stored_embedding) > 0:
            query_vector = stored_embedding
            embedding_reused = True
            if request.article is None:
                try:
                    stored_meta = self._repo.get_article_metadata(request.articleId)
                except Exception:
                    stored_meta = None
                if stored_meta is not None:
                    source_url_norm = _normalize_url(stored_meta.url)
                    source_title_key = _normalize_title_key(stored_meta.title)
                    source_canonical_url_id = _canonical_article_id_from_url(stored_meta.url)
        elif request.article is not None:
            normalized = normalize_article_for_rag(request.article)
            if len(normalized.combined_text.strip()) < 15:
                return RelatedArticlesResponse(
                    sourceArticleId=request.articleId,
                    sourceFound=True,
                    relatedArticles=[],
                    totalResults=0,
                    embeddingReused=False,
                    minSimilarityApplied=threshold,
                )
            try:
                candidate_vec = self._embeddings.embed_query(normalized.combined_text)
            except Exception as exc:
                raise IntelligenceUnavailableError(
                    "Unable to generate embedding for source article."
                ) from exc
            if candidate_vec and any(abs(v) > 0.0 for v in candidate_vec):
                query_vector = candidate_vec
        else:
            return RelatedArticlesResponse(
                sourceArticleId=request.articleId,
                sourceFound=False,
                relatedArticles=[],
                totalResults=0,
                embeddingReused=False,
                minSimilarityApplied=threshold,
            )

        if not query_vector:
            return RelatedArticlesResponse(
                sourceArticleId=request.articleId,
                sourceFound=True,
                relatedArticles=[],
                totalResults=0,
                embeddingReused=embedding_reused,
                minSimilarityApplied=threshold,
            )

        # Bounded over-fetch so self-chunks and syndicated duplicates leave up to `limit` unique hits.
        fetch_k = min(MAX_RELATED_FETCH_K, max(request.limit * 6, 20))
        try:
            raw_hits = self._repo.query_similar(
                query_embedding=query_vector,
                top_k=fetch_k,
            )
        except Exception as exc:
            raise IntelligenceUnavailableError(
                "Unable to query related articles from vector store."
            ) from exc

        best_by_article_id: dict[str, tuple[float, RelatedArticleItem]] = {}
        seen_url_norms: set[str] = set()
        seen_title_keys: set[str] = set()

        for hit in sorted(raw_hits, key=lambda h: h.similarity_score, reverse=True):
            if hit.similarity_score < threshold:
                continue

            candidate = _reconstruct_article_from_hit(hit)
            if candidate is None:
                continue

            cand_url_norm = _normalize_url(candidate.url)
            cand_url_id = _canonical_article_id_from_url(candidate.url)
            cand_title_key = _normalize_title_key(candidate.title)

            # Exclude source article by explicit ID, canonical URL hash, URL, or identical headline.
            if (
                candidate.id == request.articleId
                or (source_canonical_url_id and candidate.id == source_canonical_url_id)
                or (source_canonical_url_id and cand_url_id == source_canonical_url_id)
                or (source_url_norm and cand_url_norm == source_url_norm)
                or (source_title_key and cand_title_key == source_title_key)
            ):
                continue

            if candidate.id in best_by_article_id:
                continue
            if cand_url_norm in seen_url_norms:
                continue
            if cand_title_key and cand_title_key in seen_title_keys:
                continue

            seen_url_norms.add(cand_url_norm)
            if cand_title_key:
                seen_title_keys.add(cand_title_key)

            snippet = clean_html_and_normalize_text(hit.text)[:240]
            item = RelatedArticleItem(
                article=candidate,
                similarityScore=hit.similarity_score,
                matchedSnippet=snippet,
            )
            best_by_article_id[candidate.id] = (
                _parse_published_epoch(candidate.publishedAt),
                item,
            )

        ranked = sorted(
            best_by_article_id.values(),
            key=lambda pair: (pair[1].similarityScore, pair[0]),
            reverse=True,
        )
        selected = [item for _, item in ranked[: request.limit]]

        return RelatedArticlesResponse(
            sourceArticleId=request.articleId,
            sourceFound=True,
            relatedArticles=selected,
            totalResults=len(selected),
            embeddingReused=embedding_reused,
            minSimilarityApplied=threshold,
        )
