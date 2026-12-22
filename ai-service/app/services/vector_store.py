from __future__ import annotations

import json
import math
import os
from dataclasses import dataclass
from pathlib import Path
import threading
from typing import Any, Protocol

from app.schemas import ArticleInput
from app.utils.security import is_safe_public_http_url


@dataclass(frozen=True)
class StoredChunkHit:
    chunk_id: str
    text: str
    metadata: dict[str, Any]
    similarity_score: float


class VectorRepository(Protocol):
    """Abstract vector repository implemented by ChromaVectorRepository and test fakes."""

    def get_article_content_hash(self, article_id: str) -> str | None: ...

    def get_article_metadata(self, article_id: str) -> ArticleInput | None: ...

    def get_article_embedding(self, article_id: str) -> list[float] | None: ...

    def replace_article_chunks(
        self,
        article_id: str,
        ids: list[str],
        documents: list[str],
        embeddings: list[list[float]],
        metadatas: list[dict[str, str | int | bool]],
    ) -> int: ...

    def delete_article(self, article_id: str) -> int: ...

    def query_similar(
        self,
        query_embedding: list[float],
        top_k: int,
        article_id: str | None = None,
        category: str | None = None,
    ) -> list[StoredChunkHit]: ...

    def stats(self) -> tuple[bool, int, int]: ...


class ChromaVectorRepository:
    """Persistent ChromaDB vector store with O(1) stats tracking and atomic per-article updates."""

    def __init__(
        self,
        persist_dir: str | Path,
        collection_name: str,
        embedding_model: str,
        client: Any | None = None,
        persist_stats: bool | None = None,
    ) -> None:
        self._persist_dir = Path(persist_dir)
        self._collection_name = collection_name
        self._embedding_model = embedding_model
        self._client = client
        # Enable sidecar stats persistence whenever using default PersistentClient or explicit persist_stats=True.
        self._persist_stats = (
            persist_stats if persist_stats is not None else (client is None)
        )
        self._stats_path = self._persist_dir / f"{self._collection_name}.stats.json"
        self._collection = None
        self._lock = threading.Lock()
        self._stats_initialized = False
        self._indexed_chunks_count = 0
        self._indexed_article_ids: set[str] = set()
        self._rebuild_scans = 0

    @property
    def rebuild_scans(self) -> int:
        """Diagnostic counter incremented only when stats must be rebuilt from Chroma."""
        return self._rebuild_scans

    def _save_stats_locked(self) -> None:
        if not self._persist_stats:
            return
        try:
            self._persist_dir.mkdir(parents=True, exist_ok=True)
            tmp_path = self._stats_path.with_suffix(".stats.tmp")
            payload = {
                "collection": self._collection_name,
                "embedding_model": self._embedding_model,
                "chunks_count": self._indexed_chunks_count,
                "article_ids": sorted(self._indexed_article_ids),
            }
            tmp_path.write_text(json.dumps(payload), encoding="utf-8")
            os.replace(tmp_path, self._stats_path)
        except Exception:
            # Stats file failure must not break vector indexing.
            pass

    def _init_stats_locked(self, collection: Any) -> None:
        if self._stats_initialized:
            return

        actual_chunks = int(collection.count())

        if actual_chunks == 0:
            self._indexed_chunks_count = 0
            self._indexed_article_ids = set()
            self._stats_initialized = True
            self._save_stats_locked()
            return

        if self._persist_stats and self._stats_path.exists():
            try:
                saved = json.loads(self._stats_path.read_text(encoding="utf-8"))
                saved_chunks = int(saved.get("chunks_count", -1))
                saved_ids = saved.get("article_ids")
                if (
                    saved.get("collection") == self._collection_name
                    and saved_chunks == actual_chunks
                    and isinstance(saved_ids, list)
                ):
                    self._indexed_chunks_count = saved_chunks
                    self._indexed_article_ids = {str(item) for item in saved_ids}
                    self._stats_initialized = True
                    return
            except Exception:
                pass

        # One-time recovery scan when sidecar stats are absent or out of sync with collection.count().
        self._rebuild_scans += 1
        raw = collection.get(include=["metadatas"])
        metas = raw.get("metadatas") or []
        self._indexed_article_ids = {
            str(m.get("article_id"))
            for m in metas
            if isinstance(m, dict) and m.get("article_id")
        }
        self._indexed_chunks_count = actual_chunks
        self._stats_initialized = True
        self._save_stats_locked()

    def _ensure_collection_locked(self):
        if self._collection is not None:
            if not self._stats_initialized:
                self._init_stats_locked(self._collection)
            return self._collection

        if self._client is None:
            import chromadb

            self._persist_dir.mkdir(parents=True, exist_ok=True)
            self._client = chromadb.PersistentClient(path=str(self._persist_dir))

        collection = self._client.get_or_create_collection(
            name=self._collection_name,
            metadata={
                "hnsw:space": "cosine",
                "embedding_model": self._embedding_model,
            },
        )
        existing_model = (collection.metadata or {}).get("embedding_model")
        if existing_model and existing_model != self._embedding_model:
            raise RuntimeError(
                f"ChromaDB collection '{self._collection_name}' was indexed with "
                f"'{existing_model}', which conflicts with configured '{self._embedding_model}'."
            )

        self._collection = collection
        self._init_stats_locked(collection)
        return self._collection

    def _ensure_collection(self):
        with self._lock:
            return self._ensure_collection_locked()

    def get_article_content_hash(self, article_id: str) -> str | None:
        collection = self._ensure_collection()
        result = collection.get(
            where={"article_id": article_id},
            limit=1,
            include=["metadatas"],
        )
        metadatas = result.get("metadatas") or []
        if not metadatas:
            return None
        first_meta = metadatas[0] or {}
        val = first_meta.get("content_hash")
        return str(val) if val else None

    def get_article_metadata(self, article_id: str) -> ArticleInput | None:
        """Reconstruct verified ArticleInput metadata for a single indexed article in O(chunks_of_article)."""
        collection = self._ensure_collection()
        result = collection.get(
            where={"article_id": article_id},
            include=["documents", "metadatas"],
        )
        metas = result.get("metadatas") or []
        docs = result.get("documents") or []
        if not metas:
            return None

        indexed_chunks: list[tuple[int, dict[str, Any], str]] = []
        for idx, raw_meta in enumerate(metas):
            if not isinstance(raw_meta, dict):
                continue
            chunk_idx = int(raw_meta.get("chunk_index", idx))
            doc_text = str(docs[idx]) if idx < len(docs) and docs[idx] is not None else ""
            indexed_chunks.append((chunk_idx, raw_meta, doc_text))

        if not indexed_chunks:
            return None

        indexed_chunks.sort(key=lambda entry: entry[0])
        primary = indexed_chunks[0][1]
        url = str(primary.get("url") or "").strip()
        title = str(primary.get("title") or "").strip()
        if not url or not title or not is_safe_public_http_url(url):
            return None

        description = str(primary.get("description") or "").strip()
        reconstructed_body = "\n".join(
            chunk_text for _, _, chunk_text in indexed_chunks if chunk_text
        ).strip()

        return ArticleInput(
            id=str(primary.get("article_id") or article_id),
            title=title,
            description=description,
            content=reconstructed_body or description,
            imageUrl=str(primary.get("image_url") or "") or None,
            source=str(primary.get("source") or "Unknown Source"),
            author=str(primary.get("author") or primary.get("source") or "Staff"),
            publishedAt=str(primary.get("published_at") or ""),
            category=str(primary.get("category") or "Global"),
            url=url,
            hasFullContent=bool(primary.get("has_full_content", False)),
        )

    def get_article_embedding(self, article_id: str) -> list[float] | None:
        """Reuse stored chunk embedding(s) for an indexed article without re-running model inference."""
        collection = self._ensure_collection()
        result = collection.get(
            where={"article_id": article_id},
            include=["embeddings", "metadatas"],
        )
        raw_embeddings = result.get("embeddings")
        if raw_embeddings is None or len(raw_embeddings) == 0:
            return None

        metas = result.get("metadatas") or []
        vectors_with_index: list[tuple[int, list[float]]] = []
        for idx, raw_vec in enumerate(raw_embeddings):
            if raw_vec is None:
                continue
            vec = [float(x) for x in raw_vec]
            if not vec:
                continue
            chunk_idx = idx
            if idx < len(metas) and isinstance(metas[idx], dict):
                chunk_idx = int(metas[idx].get("chunk_index", idx))
            vectors_with_index.append((chunk_idx, vec))

        if not vectors_with_index:
            return None

        vectors_with_index.sort(key=lambda item: item[0])
        dim = len(vectors_with_index[0][1])
        if dim == 0:
            return None

        if len(vectors_with_index) == 1:
            pooled = list(vectors_with_index[0][1])
        else:
            pooled = [0.0] * dim
            valid_count = 0
            for _, vec in vectors_with_index:
                if len(vec) != dim:
                    continue
                valid_count += 1
                for i, val in enumerate(vec):
                    pooled[i] += val
            if valid_count == 0:
                return None
            pooled = [v / valid_count for v in pooled]

        norm = math.sqrt(sum(v * v for v in pooled))
        if norm <= 0.0:
            return None
        return [v / norm for v in pooled]

    def replace_article_chunks(
        self,
        article_id: str,
        ids: list[str],
        documents: list[str],
        embeddings: list[list[float]],
        metadatas: list[dict[str, str | int | bool]],
    ) -> int:
        with self._lock:
            collection = self._ensure_collection_locked()
            existing = collection.get(where={"article_id": article_id}, include=[])
            existing_ids = existing.get("ids") or []
            if existing_ids:
                collection.delete(ids=existing_ids)

            if ids:
                collection.upsert(
                    ids=ids,
                    documents=documents,
                    embeddings=embeddings,
                    metadatas=metadatas,
                )

            self._indexed_chunks_count = max(
                0, self._indexed_chunks_count - len(existing_ids) + len(ids)
            )
            if ids:
                self._indexed_article_ids.add(article_id)
            else:
                self._indexed_article_ids.discard(article_id)
            self._save_stats_locked()
            return len(ids)

    def delete_article(self, article_id: str) -> int:
        with self._lock:
            collection = self._ensure_collection_locked()
            existing = collection.get(where={"article_id": article_id}, include=[])
            existing_ids = existing.get("ids") or []
            if not existing_ids:
                self._indexed_article_ids.discard(article_id)
                return 0
            collection.delete(ids=existing_ids)
            self._indexed_chunks_count = max(
                0, self._indexed_chunks_count - len(existing_ids)
            )
            self._indexed_article_ids.discard(article_id)
            self._save_stats_locked()
            return len(existing_ids)

    def query_similar(
        self,
        query_embedding: list[float],
        top_k: int,
        article_id: str | None = None,
        category: str | None = None,
    ) -> list[StoredChunkHit]:
        collection = self._ensure_collection()
        total = collection.count()
        if total == 0:
            return []

        where_clauses: list[dict[str, str]] = []
        if article_id:
            where_clauses.append({"article_id": article_id})
        if category:
            where_clauses.append({"category": category})

        where_filter: dict[str, Any] | None = None
        if len(where_clauses) == 1:
            where_filter = where_clauses[0]
        elif len(where_clauses) > 1:
            where_filter = {"$and": where_clauses}

        n_results = min(max(1, top_k), total)
        raw = collection.query(
            query_embeddings=[query_embedding],
            n_results=n_results,
            where=where_filter,
            include=["documents", "metadatas", "distances"],
        )

        ids = (raw.get("ids") or [[]])[0]
        docs = (raw.get("documents") or [[]])[0]
        metas = (raw.get("metadatas") or [[]])[0]
        dists = (raw.get("distances") or [[]])[0]

        hits: list[StoredChunkHit] = []
        for idx, chunk_id in enumerate(ids):
            distance = (
                float(dists[idx])
                if idx < len(dists) and dists[idx] is not None
                else 1.0
            )
            similarity = max(-1.0, min(1.0, 1.0 - distance))
            hits.append(
                StoredChunkHit(
                    chunk_id=str(chunk_id),
                    text=str(
                        docs[idx] if idx < len(docs) and docs[idx] is not None else ""
                    ),
                    metadata=dict(
                        metas[idx]
                        if idx < len(metas) and metas[idx] is not None
                        else {}
                    ),
                    similarity_score=round(similarity, 4),
                )
            )
        return hits

    def stats(self) -> tuple[bool, int, int]:
        """O(1) health statistics backed by maintained counters and sidecar persistence."""
        try:
            with self._lock:
                self._ensure_collection_locked()
                return True, self._indexed_chunks_count, len(self._indexed_article_ids)
        except Exception:
            return False, 0, 0
