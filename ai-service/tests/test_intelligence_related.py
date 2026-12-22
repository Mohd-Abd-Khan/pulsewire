from __future__ import annotations

import hashlib

import chromadb
from fastapi.testclient import TestClient

from app.main import create_app
from app.schemas import ArticleInput
from app.services.embeddings import EmbeddingBackend
from app.services.vector_store import ChromaVectorRepository, StoredChunkHit
from app.container import build_service_container
from tests.conftest import (
    DeterministicTestEmbeddings,
    FakeGeminiService,
    create_ephemeral_test_app,
    make_test_settings,
    sample_article,
)

INTERNAL_HEADERS = {"X-Internal-Secret": "test-internal-service-secret-32chars!"}


class SpyDeterministicEmbeddings(DeterministicTestEmbeddings):
    def __init__(self) -> None:
        self.embed_query_calls = 0

    def embed_query(self, text: str) -> list[float]:
        self.embed_query_calls += 1
        return super().embed_query(text)


def _article_id_for_url(url: str) -> str:
    return hashlib.sha256(url.strip().lower().encode("utf-8")).hexdigest()[:16]


def test_related_endpoint_requires_internal_secret() -> None:
    app, _, _ = create_ephemeral_test_app(collection_suffix="rel_auth")
    client = TestClient(app)

    assert (
        client.post(
            "/internal/intelligence/related",
            json={"articleId": "art-1"},
        ).status_code
        == 401
    )
    assert (
        client.post(
            "/internal/intelligence/related",
            json={"articleId": "art-1"},
            headers={"X-Internal-Secret": "wrong-secret"},
        ).status_code
        == 401
    )


def test_related_semantic_retrieval_reuses_embedding_excludes_source_and_deduplicates() -> None:
    settings = make_test_settings(
        chroma_collection_name="test_related_semantic",
        related_min_similarity=0.35,
    )
    spy_embeddings = SpyDeterministicEmbeddings()
    repo = ChromaVectorRepository(
        persist_dir=settings.chroma_persist_dir,
        collection_name=settings.chroma_collection_name,
        embedding_model=spy_embeddings.model_name,
        client=chromadb.EphemeralClient(),
    )
    fake_gemini = FakeGeminiService()
    container = build_service_container(
        settings,
        embeddings=spy_embeddings,
        vector_repo=repo,
        gemini=fake_gemini,
    )
    app = create_app(settings=settings, container=container)
    client = TestClient(app)

    src_url = "https://example.com/tech/ai-chips-efficiency"
    src_id = _article_id_for_url(src_url)
    source_art = sample_article(
        article_id=src_id,
        title="AI Semiconductor Chips Cut Cloud GPU Energy",
        url=src_url,
        category="Tech",
        content="AI semiconductor chips and cloud GPU tiles cut inference power by 40%.",
    )

    # Syndicated NewsAPI copy with identical headline but different URL -> must be excluded
    syndicated_src_copy = ArticleInput(
        id="dup-src-copy",
        title="AI Semiconductor Chips Cut Cloud GPU Energy",
        description="Syndicated wire mirror.",
        content="AI semiconductor chips and cloud GPU tiles cut inference power by 40%.",
        source="WireMirror",
        publishedAt="2026-12-06T08:00:00Z",
        category="Tech",
        url="https://mirror.example.com/ai-semiconductor-chips",
    )

    # Related candidate 1 (published older, high AI+chip+gpu match)
    rel_older = ArticleInput(
        id="rel-chip-older",
        title="Cloud GPU Clusters Adopt Low-Power Semiconductor Stacks",
        description="Semiconductor chip clusters boost cloud GPU efficiency.",
        content="New cloud GPU semiconductor chip clusters cut power across AI workloads.",
        source="SiliconWire",
        publishedAt="2026-12-04T09:00:00Z",
        category="Tech",
        url="https://example.com/tech/cloud-gpu-semiconductors",
    )

    # Duplicate copy of rel_older from another provider (same headline) -> only 1 kept
    rel_older_dup = ArticleInput(
        id="rel-chip-older-dup",
        title="Cloud GPU Clusters Adopt Low-Power Semiconductor Stacks",
        description="Same wire story from second feed.",
        content="New cloud GPU semiconductor chip clusters cut power across AI workloads.",
        source="NewsMirror",
        publishedAt="2026-12-04T10:00:00Z",
        category="Tech",
        url="https://other.example.com/tech/cloud-gpu-semiconductors",
    )

    # Related candidate 2 (newer)
    rel_newer = ArticleInput(
        id="rel-chip-newer",
        title="Next-Gen AI Chip Cooling Standards Advance",
        description="Cloud semiconductor hardware cools faster.",
        content="Data centers deploy liquid cooling for AI chip and GPU racks.",
        source="HardwareDaily",
        publishedAt="2026-12-07T12:00:00Z",
        category="Tech",
        url="https://example.com/tech/ai-chip-cooling",
    )

    # Unrelated sports story -> excluded by similarity threshold
    unrelated = ArticleInput(
        id="art-sports-unrelated",
        title="Championship Football Final Ends After Extra Time",
        description="Two goals decided the championship match.",
        content="Football fans celebrated two late championship goals.",
        source="SportsDaily",
        publishedAt="2026-12-07T18:00:00Z",
        category="Sports",
        url="https://example.com/sports/championship-final",
    )

    container.ingestion.ingest_articles(
        [source_art, syndicated_src_copy, rel_older, rel_older_dup, rel_newer, unrelated]
    )
    assert spy_embeddings.embed_query_calls == 0

    res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={"articleId": src_id, "limit": 5},
    )
    assert res.status_code == 200
    body = res.json()

    assert body["sourceFound"] is True
    assert body["embeddingReused"] is True
    assert spy_embeddings.embed_query_calls == 0  # Stored embedding reused without model inference
    assert len(fake_gemini.calls) == 0  # Never calls Gemini LLM for similarity retrieval

    returned_ids = [item["article"]["id"] for item in body["relatedArticles"]]
    assert src_id not in returned_ids
    assert "dup-src-copy" not in returned_ids
    assert "art-sports-unrelated" not in returned_ids
    # Only one copy of the syndicated cloud GPU article appears
    assert len(set(returned_ids)) == len(returned_ids)
    assert not ("rel-chip-older" in returned_ids and "rel-chip-older-dup" in returned_ids)
    assert len(returned_ids) >= 2
    assert all(item["similarityScore"] >= 0.35 for item in body["relatedArticles"])


def test_related_threshold_limit_recency_tie_and_empty_results() -> None:
    class FixedVectorRepo:
        def __init__(self, hits: list[StoredChunkHit]) -> None:
            self._hits = hits

        def get_article_content_hash(self, article_id: str) -> str | None:
            return None

        def get_article_metadata(self, article_id: str) -> ArticleInput | None:
            return None

        def get_article_embedding(self, article_id: str) -> list[float] | None:
            if article_id == "missing-emb":
                return None
            return [1.0, 0.0, 0.0]

        def replace_article_chunks(self, *args, **kwargs) -> int:
            return 0

        def delete_article(self, article_id: str) -> int:
            return 0

        def query_similar(
            self,
            query_embedding: list[float],
            top_k: int,
            article_id: str | None = None,
            category: str | None = None,
        ) -> list[StoredChunkHit]:
            return self._hits[:top_k]

        def stats(self) -> tuple[bool, int, int]:
            return True, len(self._hits), len(self._hits)

    def make_hit(aid: str, score: float, published_at: str, title: str | None = None) -> StoredChunkHit:
        return StoredChunkHit(
            chunk_id=f"{aid}::chunk::0000",
            text=f"Content snippet for {aid}",
            metadata={
                "article_id": aid,
                "title": title or f"Headline {aid}",
                "url": f"https://example.com/{aid}",
                "source": "Wire",
                "author": "Staff",
                "category": "Tech",
                "published_at": published_at,
                "image_url": "",
                "description": f"Summary for {aid}",
                "has_full_content": False,
            },
            similarity_score=score,
        )

    hits = [
        make_hit("a-tie-older", 0.80, "2026-12-01T10:00:00Z"),
        make_hit("a-tie-newer", 0.80, "2026-12-05T10:00:00Z"),
        make_hit("a-mid", 0.65, "2026-12-06T10:00:00Z"),
        make_hit("a-below-cutoff", 0.30, "2026-12-07T10:00:00Z"),
    ]
    settings = make_test_settings(related_min_similarity=0.50)
    container = build_service_container(
        settings,
        embeddings=DeterministicTestEmbeddings(),
        vector_repo=FixedVectorRepo(hits),
        gemini=FakeGeminiService(),
    )
    app = create_app(settings=settings, container=container)
    client = TestClient(app)

    # Limit = 2 keeps top 2 after sorting by relevance desc, recency desc on ties
    res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={"articleId": "source-1", "limit": 2},
    )
    assert res.status_code == 200
    body = res.json()
    assert [x["article"]["id"] for x in body["relatedArticles"]] == [
        "a-tie-newer",
        "a-tie-older",
    ]

    # High threshold yields clean empty list without error
    empty_res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={"articleId": "source-1", "limit": 5, "minSimilarity": 0.95},
    )
    assert empty_res.status_code == 200
    assert empty_res.json()["relatedArticles"] == []
    assert empty_res.json()["totalResults"] == 0
    assert empty_res.json()["sourceFound"] is True

    # Missing embedding & no article payload -> sourceFound=False, empty list
    missing_res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={"articleId": "missing-emb", "limit": 5},
    )
    assert missing_res.status_code == 200
    assert missing_res.json()["sourceFound"] is False
    assert missing_res.json()["relatedArticles"] == []

    # Missing embedding WITH valid article payload -> computes embedding once & retrieves matches
    with_art_res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={
            "articleId": "missing-emb",
            "article": sample_article(article_id="missing-emb").model_dump(),
            "limit": 3,
        },
    )
    assert with_art_res.status_code == 200
    assert with_art_res.json()["sourceFound"] is True
    assert with_art_res.json()["embeddingReused"] is False
    assert [x["article"]["id"] for x in with_art_res.json()["relatedArticles"]] == [
        "a-tie-newer",
        "a-tie-older",
        "a-mid",
    ]


def test_related_handles_vector_store_errors_safely_with_503() -> None:
    class FailingRepo:
        def get_article_content_hash(self, article_id: str) -> str | None:
            return None

        def get_article_metadata(self, article_id: str) -> ArticleInput | None:
            return None

        def get_article_embedding(self, article_id: str) -> list[float] | None:
            raise RuntimeError("Chroma disk I/O error test-internal-service-secret-32chars!")

        def replace_article_chunks(self, *args, **kwargs) -> int:
            return 0

        def delete_article(self, article_id: str) -> int:
            return 0

        def query_similar(self, *args, **kwargs) -> list[StoredChunkHit]:
            return []

        def stats(self) -> tuple[bool, int, int]:
            return False, 0, 0

    settings = make_test_settings()
    container = build_service_container(
        settings,
        embeddings=DeterministicTestEmbeddings(),
        vector_repo=FailingRepo(),
        gemini=FakeGeminiService(),
    )
    app = create_app(settings=settings, container=container)
    client = TestClient(app)

    res = client.post(
        "/internal/intelligence/related",
        headers=INTERNAL_HEADERS,
        json={"articleId": "art-1"},
    )
    assert res.status_code == 503
    assert "test-internal-service-secret" not in res.text
