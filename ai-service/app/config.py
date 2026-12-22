from __future__ import annotations

from functools import lru_cache
from pathlib import Path
from typing import Literal

from pydantic import AliasChoices, Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class AISettings(BaseSettings):
    """Configuration for the internal PulseWire FastAPI AI & RAG service."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    # Server & internal authentication
    ai_host: str = Field(default="127.0.0.1")
    ai_port: int = Field(default=8000, ge=1, le=65535)
    ai_internal_secret: str = Field(default="")
    environment: Literal["development", "production", "test"] = Field(
        default="development"
    )
    log_level: str = Field(default="INFO")

    # Gemini configuration
    gemini_api_key: str = Field(default="")
    gemini_model: str = Field(default="gemini-3.5-flash-lite")
    gemini_temperature: float = Field(default=0.2, ge=0.0, le=1.0)
    gemini_max_output_tokens: int = Field(default=700, ge=64, le=4096)
    gemini_timeout_seconds: float = Field(default=20.0, ge=1.0, le=120.0)
    gemini_max_retries: int = Field(default=1, ge=0, le=3)

    # Embeddings & ChromaDB vector store
    embedding_model: str = Field(default="sentence-transformers/all-MiniLM-L6-v2")
    chroma_persist_dir: str = Field(
        default="./data/chroma",
        validation_alias=AliasChoices("CHROMA_PERSIST_DIR", "CHROMA_PERSIST_DIRECTORY"),
    )
    chroma_collection_name: str = Field(default="pulsewire_articles")

    # Ingestion & RAG tuning
    chunk_size_chars: int = Field(default=900, ge=200, le=4000)
    chunk_overlap_chars: int = Field(default=150, ge=0, le=1000)
    direct_context_max_chars: int = Field(default=1800, ge=300, le=10000)
    rag_top_k: int = Field(default=6, ge=1, le=20)
    rag_min_relevance_score: float = Field(default=0.25, ge=-1.0, le=1.0)
    rag_max_context_chars: int = Field(default=8000, ge=1000, le=32000)
    max_ingest_batch_size: int = Field(default=50, ge=1, le=200)
    related_min_similarity: float = Field(default=0.35, ge=-1.0, le=1.0)
    related_default_limit: int = Field(default=5, ge=1, le=12)

    @field_validator("chunk_overlap_chars")
    @classmethod
    def validate_overlap(cls, v: int, info) -> int:
        chunk_size = info.data.get("chunk_size_chars", 900)
        if v >= chunk_size:
            raise ValueError("CHUNK_OVERLAP_CHARS must be strictly less than CHUNK_SIZE_CHARS.")
        return v

    @property
    def resolved_chroma_dir(self) -> Path:
        return Path(self.chroma_persist_dir).expanduser().resolve()

    @property
    def has_gemini_key(self) -> bool:
        return bool(self.gemini_api_key.strip())

    @property
    def has_internal_secret(self) -> bool:
        return len(self.ai_internal_secret.strip()) >= 16


@lru_cache(maxsize=1)
def get_settings() -> AISettings:
    return AISettings()
