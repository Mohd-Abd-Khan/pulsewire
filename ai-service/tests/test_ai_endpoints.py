from __future__ import annotations

from fastapi.testclient import TestClient

from app.services.gemini_client import (
    GeminiConfigError,
    GeminiRateLimitError,
    GeminiTimeoutError,
    GeminiUnavailableError,
)
from tests.conftest import (
    FakeGeminiService,
    create_ephemeral_test_app,
    make_test_settings,
    sample_article,
)

INTERNAL_HEADERS = {"X-Internal-Secret": "test-internal-service-secret-32chars!"}


def test_health_endpoint_does_not_leak_secrets_and_reports_stats() -> None:
    app, _, _ = create_ephemeral_test_app(collection_suffix="health")
    client = TestClient(app)

    res = client.get("/health")
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "ok"
    assert body["service"] == "pulsewire-ai-service"
    assert body["chromaReady"] is True
    assert body["geminiConfigured"] is True
    assert body["internalSecretConfigured"] is True
    assert "fake-gemini-key" not in str(body)
    assert "test-internal-service-secret" not in str(body)


def test_internal_endpoints_require_valid_internal_secret() -> None:
    app, _, _ = create_ephemeral_test_app(collection_suffix="auth")
    client = TestClient(app)
    art = sample_article().model_dump()

    # Missing secret -> 401
    assert client.post("/internal/articles/ingest", json={"articles": [art]}).status_code == 401
    assert client.get(f"/internal/articles/{art['id']}").status_code == 401
    assert client.post("/internal/ai/ask-article", json={"article": art, "question": "Main point?"}).status_code == 401
    assert client.post("/internal/ai/discover", json={"query": "AI chips"}).status_code == 401
    assert client.post("/internal/ai/summarize", json={"article": art}).status_code == 401
    assert client.delete(f"/internal/articles/{art['id']}").status_code == 401

    # Wrong secret -> 401
    assert (
        client.post(
            "/internal/ai/discover",
            json={"query": "AI chips"},
            headers={"X-Internal-Secret": "wrong-secret"},
        ).status_code
        == 401
    )

    # Unconfigured internal secret -> 503 fail closed
    unconfigured_app, _, _ = create_ephemeral_test_app(
        settings=make_test_settings(ai_internal_secret=""),
        collection_suffix="unconf",
    )
    assert (
        TestClient(unconfigured_app)
        .post("/internal/ai/discover", json={"query": "AI chips"}, headers=INTERNAL_HEADERS)
        .status_code
        == 503
    )


def test_ask_article_direct_context_and_long_article_rag_isolation() -> None:
    fake_gemini = FakeGeminiService()
    fake_gemini.next_text = (
        "The SiliconWorks chip cuts transformer inference energy by 40% [Next-Gen AI Accelerator Chips]."
    )
    app, container, _ = create_ephemeral_test_app(
        fake_gemini=fake_gemini,
        collection_suffix="ask",
    )
    client = TestClient(app)

    # Seed an unrelated finance article to ensure Ask the Article never retrieves from it
    finance_art = sample_article(
        article_id="art-unrelated-fin",
        title="Global Bond Yields Decline",
        url="https://example.com/fin/bonds",
        category="Finance",
        description="Bond yields fell 12 basis points across European markets.",
        content="Central bank commentary supported government bond valuations.",
    )
    container.ingestion.ingest_articles([finance_art])

    # 1. Short article -> direct context
    short_art = sample_article()
    res_short = client.post(
        "/internal/ai/ask-article",
        headers=INTERNAL_HEADERS,
        json={"article": short_art.model_dump(), "question": "How much power does it save?"},
    )
    assert res_short.status_code == 200
    body_short = res_short.json()
    assert body_short["retrievalMode"] == "direct-context"
    assert body_short["mode"] == "gemini-direct"
    assert body_short["citations"][0]["articleId"] == short_art.id
    assert body_short["citations"][0]["url"] == short_art.url
    assert body_short["insufficientEvidence"] is False

    # 2. Long article (> 1800 chars) -> article-specific RAG retrieval
    long_content = " ".join(
        [
            f"Paragraph {i}: SiliconWorks verified 40% lower watts per token using HBM3E memory."
            for i in range(40)
        ]
    )
    long_art = sample_article(
        article_id="art-long-rag",
        content=long_content,
        has_full_content=True,
    )
    res_long = client.post(
        "/internal/ai/ask-article",
        headers=INTERNAL_HEADERS,
        json={"article": long_art.model_dump(), "question": "Which memory does SiliconWorks use?"},
    )
    assert res_long.status_code == 200
    body_long = res_long.json()
    assert body_long["retrievalMode"] == "article-rag"
    assert body_long["mode"] == "gemini-rag"
    assert len(body_long["citations"]) == 1
    assert body_long["citations"][0]["articleId"] == "art-long-rag"
    assert "Global Bond Yields Decline" not in str(
        fake_gemini.calls[-1]["user_prompt"] or ""
    )

    # 3. Insufficient text on article -> no fabricated answer
    tiny_art = sample_article(
        article_id="art-tiny-001",
        title="Brief",
        description="",
        content="",
    )
    res_tiny = client.post(
        "/internal/ai/ask-article",
        headers=INTERNAL_HEADERS,
        json={"article": tiny_art.model_dump(), "question": "What happened?"},
    )
    assert res_tiny.status_code == 200
    assert res_tiny.json()["insufficientEvidence"] is True
    assert res_tiny.json()["retrievalMode"] == "insufficient-context"


def test_discover_news_multi_article_rag_citations_and_insufficient_evidence() -> None:
    fake_gemini = FakeGeminiService()
    fake_gemini.next_text = (
        "Based on [Source 1], SiliconWorks AI chips cut power consumption by 40%. "
        "Exact pricing is not mentioned in the retrieved sources."
    )
    app, _, _ = create_ephemeral_test_app(
        fake_gemini=fake_gemini,
        collection_suffix="discover",
    )
    client = TestClient(app)

    ai_art = sample_article(
        article_id="art-disc-ai",
        title="AI Chips Cut Server Power",
        url="https://example.com/tech/ai-power",
        category="Tech",
        content="AI semiconductor chips lowered cloud GPU energy consumption.",
    )
    sport_art = sample_article(
        article_id="art-disc-sport",
        title="Championship Final Ends in Thrilling Penalty Shootout",
        url="https://example.com/sports/final",
        category="Sports",
        description="Football championship final decided after extra time and penalties.",
        content="Two late goals carried the football club to the championship trophy.",
    )

    ingest_res = client.post(
        "/internal/articles/ingest",
        headers=INTERNAL_HEADERS,
        json={"articles": [ai_art.model_dump(), sport_art.model_dump()]},
    )
    assert ingest_res.status_code == 200
    assert ingest_res.json()["indexedCount"] == 2

    res = client.post(
        "/internal/ai/discover",
        headers=INTERNAL_HEADERS,
        json={"query": "Find recent AI semiconductor chip news", "category": "Tech"},
    )
    assert res.status_code == 200
    body = res.json()
    assert body["insufficientEvidence"] is False
    assert body["interpretedCategory"] == "Tech"
    assert len(body["citations"]) == 1
    assert body["citations"][0]["articleId"] == "art-disc-ai"
    assert body["citations"][0]["url"] == ai_art.url
    assert body["articles"][0]["id"] == "art-disc-ai"

    # Unmatched topic yields honest insufficientEvidence instead of hallucinating
    miss_res = client.post(
        "/internal/ai/discover",
        headers=INTERNAL_HEADERS,
        json={"query": "quantum submarine archaeology expedition"},
    )
    assert miss_res.status_code == 200
    miss_body = miss_res.json()
    assert miss_body["insufficientEvidence"] is True
    assert miss_body["articles"] == []
    assert miss_body["citations"] == []


def test_summarize_lengths_and_safe_extractive_fallback_on_gemini_failure() -> None:
    fake_gemini = FakeGeminiService()
    fake_gemini.next_json = {
        "bullets": [
            "Point 1 from article.",
            "Point 2 from article.",
            "Point 3 from article.",
            "Point 4 from article.",
            "Point 5 from article.",
        ],
        "summary": "Overview of article.",
    }
    app, _, _ = create_ephemeral_test_app(
        fake_gemini=fake_gemini,
        collection_suffix="summarize",
    )
    client = TestClient(app)
    art = sample_article()

    # Detailed -> up to 5 bullets via Gemini
    detailed_res = client.post(
        "/internal/ai/summarize",
        headers=INTERNAL_HEADERS,
        json={"article": art.model_dump(), "summaryLength": "detailed"},
    )
    assert detailed_res.status_code == 200
    detailed_body = detailed_res.json()
    assert detailed_body["isFallback"] is False
    assert detailed_body["mode"] == "gemini"
    assert detailed_body["summaryLength"] == "detailed"
    assert len(detailed_body["bullets"]) == 5

    # Gemini timeout -> safe extractive fallback from real article text only
    fake_gemini.raise_error = GeminiTimeoutError("Timed out")
    fallback_res = client.post(
        "/internal/ai/summarize",
        headers=INTERNAL_HEADERS,
        json={"article": art.model_dump(), "summaryLength": "short"},
    )
    assert fallback_res.status_code == 200
    fb_body = fallback_res.json()
    assert fb_body["isFallback"] is True
    assert fb_body["mode"] == "extractive-fallback"
    assert len(fb_body["bullets"]) >= 1
    assert "SiliconWorks" in " ".join(fb_body["bullets"]) or "40%" in " ".join(fb_body["bullets"])


def test_gemini_error_mapping_for_chat_endpoints() -> None:
    fake_gemini = FakeGeminiService()
    app, _, _ = create_ephemeral_test_app(
        fake_gemini=fake_gemini,
        collection_suffix="errors",
    )
    client = TestClient(app)
    art = sample_article().model_dump()

    for exc, expected_status in (
        (GeminiConfigError("missing key"), 503),
        (GeminiRateLimitError("429 quota"), 429),
        (GeminiTimeoutError("timeout"), 504),
        (GeminiUnavailableError("bad json"), 502),
    ):
        fake_gemini.raise_error = exc
        res = client.post(
            "/internal/ai/ask-article",
            headers=INTERNAL_HEADERS,
            json={"article": art, "question": "Summarize impact"},
        )
        assert res.status_code == expected_status


def test_internal_get_indexed_article_supports_restart_recovery() -> None:
    app, _, _ = create_ephemeral_test_app(collection_suffix="get_meta")
    client = TestClient(app)
    art = sample_article(article_id="art-meta-001")

    assert (
        client.get(f"/internal/articles/{art.id}", headers=INTERNAL_HEADERS).status_code
        == 404
    )

    ingest_res = client.post(
        "/internal/articles/ingest",
        headers=INTERNAL_HEADERS,
        json={"articles": [art.model_dump()]},
    )
    assert ingest_res.status_code == 200

    fetch_res = client.get(
        f"/internal/articles/{art.id}", headers=INTERNAL_HEADERS
    )
    assert fetch_res.status_code == 200
    body = fetch_res.json()
    assert body["id"] == art.id
    assert body["title"] == art.title
    assert body["url"] == art.url


def test_ask_article_flags_natural_refusal_phrases_as_insufficient() -> None:
    fake_gemini = FakeGeminiService()
    fake_gemini.next_text = (
        "Based on the provided article text, there is no information about quarterly dividends."
    )
    app, _, _ = create_ephemeral_test_app(
        fake_gemini=fake_gemini,
        collection_suffix="refusal_phrase",
    )
    client = TestClient(app)
    art = sample_article(article_id="art-refusal-001")

    res = client.post(
        "/internal/ai/ask-article",
        headers=INTERNAL_HEADERS,
        json={"article": art.model_dump(), "question": "What was the dividend payout?"},
    )
    assert res.status_code == 200
    assert res.json()["insufficientEvidence"] is True
