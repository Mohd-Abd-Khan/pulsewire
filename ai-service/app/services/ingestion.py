from __future__ import annotations

from app.schemas import ArticleInput, DeleteArticleResponse, IngestArticlesResponse
from app.services.chunking import build_article_chunks
from app.services.embeddings import EmbeddingBackend
from app.services.vector_store import VectorRepository


class ArticleIngestionService:
    """Idempotent ingestion pipeline: clean -> deduplicate -> chunk -> embed -> store."""

    def __init__(
        self,
        embedding_service: EmbeddingBackend,
        vector_repo: VectorRepository,
        chunk_size_chars: int = 900,
        chunk_overlap_chars: int = 150,
    ) -> None:
        self._embeddings = embedding_service
        self._repo = vector_repo
        self._chunk_size_chars = chunk_size_chars
        self._chunk_overlap_chars = chunk_overlap_chars

    def ingest_articles(
        self,
        articles: list[ArticleInput],
        replace_existing: bool = True,
    ) -> IngestArticlesResponse:
        indexed_count = 0
        updated_count = 0
        unchanged_count = 0
        skipped_count = 0
        chunks_written = 0
        processed_ids: list[str] = []
        skipped_reasons: list[str] = []
        seen_in_batch: set[str] = set()

        for article in articles:
            if article.id in seen_in_batch:
                skipped_count += 1
                skipped_reasons.append(f"{article.id}: duplicate entry in ingestion batch.")
                continue
            seen_in_batch.add(article.id)

            normalized, chunks = build_article_chunks(
                article,
                chunk_size_chars=self._chunk_size_chars,
                chunk_overlap_chars=self._chunk_overlap_chars,
            )
            if not chunks:
                skipped_count += 1
                skipped_reasons.append(f"{article.id}: empty normalized content.")
                continue

            existing_hash = self._repo.get_article_content_hash(article.id)
            if existing_hash is not None and existing_hash == normalized.content_hash:
                if replace_existing:
                    unchanged_count += 1
                    processed_ids.append(article.id)
                    continue

            texts = [chunk.text for chunk in chunks]
            vectors = self._embeddings.embed_documents(texts)
            written = self._repo.replace_article_chunks(
                article_id=article.id,
                ids=[chunk.chunk_id for chunk in chunks],
                documents=texts,
                embeddings=vectors,
                metadatas=[chunk.metadata for chunk in chunks],
            )
            chunks_written += written
            processed_ids.append(article.id)
            if existing_hash is None:
                indexed_count += 1
            else:
                updated_count += 1

        return IngestArticlesResponse(
            indexedCount=indexed_count,
            updatedCount=updated_count,
            unchangedCount=unchanged_count,
            skippedCount=skipped_count,
            chunksWritten=chunks_written,
            articleIds=processed_ids,
            skippedReasons=skipped_reasons,
        )

    def get_article(self, article_id: str) -> ArticleInput | None:
        return self._repo.get_article_metadata(article_id)

    def delete_article(self, article_id: str) -> DeleteArticleResponse:
        deleted_chunks = self._repo.delete_article(article_id)
        return DeleteArticleResponse(
            articleId=article_id,
            deletedChunks=deleted_chunks,
            deleted=deleted_chunks > 0,
        )
