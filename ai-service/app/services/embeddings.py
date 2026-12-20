from __future__ import annotations

import os
import threading
from typing import Protocol, Sequence


class EmbeddingBackend(Protocol):
    """Protocol implemented by real SentenceTransformer or deterministic test doubles."""

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]: ...

    def embed_query(self, text: str) -> list[float]: ...

    @property
    def model_name(self) -> str: ...


class SentenceTransformerEmbeddingService:
    """Lazy-loading Sentence Transformers wrapper ensuring consistent indexing/query dimensions."""

    def __init__(self, model_name: str = "sentence-transformers/all-MiniLM-L6-v2") -> None:
        self._model_name = model_name
        self._model = None
        self._dimension: int | None = None
        self._lock = threading.Lock()

    @property
    def model_name(self) -> str:
        return self._model_name

    @property
    def dimension(self) -> int | None:
        return self._dimension

    def _get_model(self):
        if self._model is None:
            with self._lock:
                if self._model is None:
                    # Standard HTTPS download is more reliable than xethub CAS across restricted networks/proxies.
                    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
                    os.environ.setdefault("HF_HUB_DISABLE_SYMLINKS_WARNING", "1")
                    from sentence_transformers import SentenceTransformer

                    loaded = SentenceTransformer(self._model_name)
                    dim_fn = getattr(loaded, "get_embedding_dimension", None) or getattr(
                        loaded, "get_sentence_embedding_dimension", None
                    )
                    self._dimension = int(dim_fn()) if callable(dim_fn) else None
                    self._model = loaded
        return self._model

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        if not texts:
            return []
        model = self._get_model()
        vectors = model.encode(
            list(texts),
            normalize_embeddings=True,
            convert_to_numpy=True,
            show_progress_bar=False,
        )
        result = [list(map(float, row)) for row in vectors]
        if result and self._dimension is not None and len(result[0]) != self._dimension:
            raise ValueError(
                f"Embedding dimension mismatch for {self._model_name}: expected {self._dimension}, got {len(result[0])}."
            )
        return result

    def embed_query(self, text: str) -> list[float]:
        vectors = self.embed_documents([text])
        return vectors[0] if vectors else []
