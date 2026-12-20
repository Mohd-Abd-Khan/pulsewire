from __future__ import annotations

from pathlib import Path

import chromadb

from app.schemas import ArticleInput
from app.services.chunking import (
    build_article_chunks,
    build_chunk_id,
    clean_html_and_normalize_text,
    split_text_into_chunks,
)
from app.services.ingestion import ArticleIngestionService
from app.services.retrieval import RetrievalService
from app.services.vector_store import ChromaVectorRepository
from app.utils.security import is_safe_public_http_url
from tests.conftest import DeterministicTestEmbeddings, sample_article


def test_clean_html_and_normalize_text_strips_scripts_truncation_and_duplicate_lines() -> None:
    raw = (
        "<p><strong>Breaking</strong> update on grid batteries.</p>"
        "<script>alert('xss')</script>"
        "<p>Breaking update on grid batteries.</p>"
        "<p>New storage plants launch next spring. [+1420 chars]</p>"
    )
    cleaned = clean_html_and_normalize_text(raw)
    assert "script" not in cleaned.lower()
    assert "[+1420 chars]" not in cleaned
    assert cleaned.lower().count("breaking update on grid batteries.") == 1
    assert "New storage plants launch next spring." in cleaned


def test_chunking_produces_deterministic_ids_and_overlapping_chunks() -> None:
    long_body = " ".join(
        [
            f"Sentence {idx}: Semiconductor fabrication facilities expanded modular cleanroom capacity across regional hubs."
            for idx in range(25)
        ]
    )
    article = sample_article(
        article_id="art-long-001",
        content=long_body,
        has_full_content=True,
    )

    _, chunks_a = build_article_chunks(article, chunk_size_chars=500, chunk_overlap_chars=100)
    _, chunks_b = build_article_chunks(article, chunk_size_chars=500, chunk_overlap_chars=100)

    assert len(chunks_a) > 2
    assert [c.chunk_id for c in chunks_a] == [c.chunk_id for c in chunks_b]
    assert chunks_a[0].chunk_id == build_chunk_id("art-long-001", 0)
    assert chunks_a[0].metadata["article_id"] == "art-long-001"
    assert chunks_a[0].metadata["category"] == "Tech"
    assert chunks_a[0].metadata["url"] == article.url

    # Ensure split_text_into_chunks preserves overlap between adjacent chunks
    raw_chunks = split_text_into_chunks(long_body, chunk_size_chars=400, chunk_overlap_chars=120)
    assert len(raw_chunks) >= 3
    tail_word_of_first = raw_chunks[0].split()[-1]
    assert tail_word_of_first in raw_chunks[1]


def test_idempotent_ingestion_and_atomic_article_update(tmp_path: Path) -> None:
    chroma_dir = tmp_path / "chroma"
    embeddings = DeterministicTestEmbeddings()
    repo = ChromaVectorRepository(
        persist_dir=chroma_dir,
        collection_name="test_persist",
        embedding_model=embeddings.model_name,
    )
    ingestion = ArticleIngestionService(
        embedding_service=embeddings,
        vector_repo=repo,
        chunk_size_chars=260,
        chunk_overlap_chars=60,
    )

    v1 = sample_article(
        article_id="art-update-001",
        content="Initial detailed report. " * 30,
        has_full_content=True,
    )
    res1 = ingestion.ingest_articles([v1])
    assert res1.indexedCount == 1
    assert res1.updatedCount == 0
    assert res1.chunksWritten > 1

    # Re-ingesting identical article must be skipped as unchanged (no duplicate chunks)
    res_repeat = ingestion.ingest_articles([v1])
    assert res_repeat.indexedCount == 0
    assert res_repeat.unchangedCount == 1
    assert res_repeat.chunksWritten == 0

    _, before_chunks, before_articles = repo.stats()
    assert before_articles == 1
    assert before_chunks == res1.chunksWritten

    # Updating to shorter content replaces stale trailing chunks cleanly
    v2 = sample_article(
        article_id="art-update-001",
        content="Updated concise bulletin confirming final deployment.",
        has_full_content=False,
    )
    res_update = ingestion.ingest_articles([v2])
    assert res_update.updatedCount == 1
    assert res_update.chunksWritten == 1

    _, after_chunks, after_articles = repo.stats()
    assert after_articles == 1
    assert after_chunks == 1

    # Restart recovery: fresh repository instance loads sidecar stats in O(1) without scanning all chunks
    restarted_repo = ChromaVectorRepository(
        persist_dir=chroma_dir,
        collection_name="test_persist",
        embedding_model=embeddings.model_name,
    )
    assert restarted_repo.stats() == (True, 1, 1)
    assert restarted_repo.rebuild_scans == 0
    recovered_meta = restarted_repo.get_article_metadata("art-update-001")
    assert recovered_meta is not None
    assert recovered_meta.title == v2.title
    assert recovered_meta.url == v2.url

    # Delete removes all chunks for article and keeps stats accurate
    restarted_ingestion = ArticleIngestionService(embeddings, restarted_repo)
    deleted = restarted_ingestion.delete_article("art-update-001")
    assert deleted.deleted is True
    assert deleted.deletedChunks == 1
    assert restarted_repo.stats() == (True, 0, 0)


def test_retrieval_isolation_by_article_id_and_category() -> None:
    client = chromadb.EphemeralClient()
    embeddings = DeterministicTestEmbeddings()
    repo = ChromaVectorRepository(
        persist_dir="./tmp_unused",
        collection_name="isolation_suite",
        embedding_model=embeddings.model_name,
        client=client,
    )
    ingestion = ArticleIngestionService(embeddings, repo, chunk_size_chars=400, chunk_overlap_chars=50)
    retrieval = RetrievalService(embeddings, repo, default_top_k=5, min_relevance_score=0.05)

    tech_art = sample_article(
        article_id="art-tech-1",
        title="AI Chip Architecture Cuts Cloud Energy",
        url="https://example.com/tech/1",
        category="Tech",
        content="New semiconductor AI chip design optimizes GPU matrix throughput.",
    )
    finance_art = sample_article(
        article_id="art-fin-1",
        title="Central Bank Signals Steady Inflation Rate Outlook",
        url="https://example.com/fin/1",
        category="Finance",
        description="Markets rallied after the bank held benchmark interest rates steady.",
        content="Bond market yields eased as inflation cooled across consumer sectors.",
    )
    ingestion.ingest_articles([tech_art, finance_art])

    # Article-specific retrieval must never return unrelated articles
    isolated = retrieval.retrieve(
        "inflation bank rates",
        article_id="art-tech-1",
        min_relevance_score=-1.0,
    )
    assert len(isolated.hits) >= 1
    assert all(hit.metadata["article_id"] == "art-tech-1" for hit in isolated.hits)

    # Category filtering returns matching category articles only
    fin_ctx = retrieval.retrieve("bank inflation", category="Finance", min_relevance_score=0.1)
    assert len(fin_ctx.citations) == 1
    assert fin_ctx.citations[0].articleId == "art-fin-1"


def test_ssrf_url_validation_blocks_internal_hosts() -> None:
    assert is_safe_public_http_url("https://reuters.com/world/story") is True
    assert is_safe_public_http_url("http://127.0.0.1:8000/internal") is False
    assert is_safe_public_http_url("http://localhost:5000/api") is False
    assert is_safe_public_http_url("http://169.254.169.254/latest/meta-data") is False
    assert is_safe_public_http_url("http://10.0.0.5/admin") is False
    assert is_safe_public_http_url("file:///etc/passwd") is False
    assert is_safe_public_http_url("javascript:alert(1)") is False
