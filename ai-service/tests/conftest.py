from __future__ import annotations

import math
from typing import Any, Sequence

import chromadb

from app.config import AISettings
from app.container import build_service_container
from app.main import create_app
from app.schemas import ArticleInput
from app.services.gemini_client import (
    GeminiBackend,
    GeminiConfigError,
    GeminiTimeoutError,
    GeminiUnavailableError,
)
from app.services.vector_store import ChromaVectorRepository


class DeterministicTestEmbeddings:
    """Fast local deterministic bag-of-keywords embedding double for tests."""

    VOCAB = (
        "ai",
        "chip",
        "chips",
        "semiconductor",
        "gpu",
        "finance",
        "market",
        "inflation",
        "rate",
        "bank",
        "climate",
        "energy",
        "solar",
        "battery",
        "football",
        "championship",
        "goals",
        "quantum",
        "cloud",
        "security",
        "privacy",
        "injection",
    )

    @property
    def model_name(self) -> str:
        return "test-deterministic-embeddings-v1"

    def _encode_one(self, text: str) -> list[float]:
        lowered = (text or "").lower()
        vec = [float(lowered.count(term)) for term in self.VOCAB]
        # Small non-zero floor based on length parity so vectors never vanish
        vec.append(0.05)
        norm = math.sqrt(sum(v * v for v in vec)) or 1.0
        return [v / norm for v in vec]

    def embed_documents(self, texts: Sequence[str]) -> list[list[float]]:
        return [self._encode_one(t) for t in texts]

    def embed_query(self, text: str) -> list[float]:
        return self._encode_one(text)


class FakeGeminiService:
    """Configurable Gemini test double inspecting prompts and simulating responses or failures."""

    def __init__(self, *, configured: bool = True) -> None:
        self.configured = configured
        self.calls: list[dict[str, str | None]] = []
        self.next_text: str | None = None
        self.next_json: dict | None = None
        self.raise_error: Exception | None = None

    @property
    def is_configured(self) -> bool:
        return self.configured

    @property
    def model_name(self) -> str:
        return "gemini-2.5-flash-test"

    async def generate_text(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
        response_mime_type: str | None = None,
    ) -> str:
        if not self.configured:
            raise GeminiConfigError("Gemini API key is not configured.")
        if self.raise_error is not None:
            raise self.raise_error

        self.calls.append(
            {
                "system_instruction": system_instruction,
                "user_prompt": user_prompt,
                "response_mime_type": response_mime_type,
            }
        )
        if self.next_text is not None:
            return self.next_text
        return "Grounded response based strictly on the provided context."

    async def generate_json(
        self,
        *,
        system_instruction: str,
        user_prompt: str,
        temperature: float | None = None,
        max_output_tokens: int | None = None,
    ) -> dict:
        if not self.configured:
            raise GeminiConfigError("Gemini API key is not configured.")
        if self.raise_error is not None:
            raise self.raise_error

        self.calls.append(
            {
                "system_instruction": system_instruction,
                "user_prompt": user_prompt,
                "response_mime_type": "application/json",
            }
        )
        if self.next_json is not None:
            return self.next_json
        return {
            "bullets": [
                "Key development confirmed in the article excerpt.",
                "Engineers verified measurable efficiency gains.",
                "Rollout timeline targets the upcoming fiscal quarter.",
            ],
            "summary": "Key development confirmed in the article with measurable efficiency gains.",
        }


def make_test_settings(**overrides: Any) -> AISettings:
    defaults: dict[str, Any] = {
        "environment": "test",
        "ai_internal_secret": "test-internal-service-secret-32chars!",
        "gemini_api_key": "fake-gemini-key-for-tests-only",
        "embedding_model": "test-deterministic-embeddings-v1",
        "chroma_persist_dir": "./data/test_chroma",
        "chroma_collection_name": "test_articles",
        "rag_min_relevance_score": 0.15,
    }
    defaults.update(overrides)
    return AISettings(**defaults)


def create_ephemeral_test_app(
    *,
    settings: AISettings | None = None,
    fake_gemini: FakeGeminiService | None = None,
    collection_suffix: str = "suite",
):
    cfg = settings or make_test_settings(
        chroma_collection_name=f"test_articles_{collection_suffix}"
    )
    embeddings = DeterministicTestEmbeddings()
    ephemeral_client = chromadb.EphemeralClient()
    repo = ChromaVectorRepository(
        persist_dir=cfg.chroma_persist_dir,
        collection_name=cfg.chroma_collection_name,
        embedding_model=embeddings.model_name,
        client=ephemeral_client,
    )
    gemini: GeminiBackend = fake_gemini or FakeGeminiService()
    container = build_service_container(
        cfg,
        embeddings=embeddings,
        vector_repo=repo,
        gemini=gemini,
    )
    app = create_app(settings=cfg, container=container)
    return app, container, gemini


def sample_article(
    article_id: str = "art-ai-chips-001",
    title: str = "Next-Gen AI Accelerator Chips Cut Server Power Draw by 40%",
    url: str = "https://example.com/tech/ai-chips-power-draw",
    category: str = "Tech",
    source: str = "TechLedger",
    description: str = "Hardware engineers unveiled a new chip architecture reducing cloud inference energy use by 40%.",
    content: str = (
        "Engineers at SiliconWorks published benchmark results showing a 40% drop in watts per token "
        "during transformer inference. The chip integrates high-bandwidth memory stacks and localized "
        "power gating across compute tiles. Pilot server clusters are scheduled for deployment in Q3."
    ),
    has_full_content: bool = False,
) -> ArticleInput:
    return ArticleInput(
        id=article_id,
        title=title,
        description=description,
        content=content,
        source=source,
        author="Editorial Staff",
        publishedAt="2026-12-05T10:00:00Z",
        category=category,
        url=url,
        hasFullContent=has_full_content,
    )
