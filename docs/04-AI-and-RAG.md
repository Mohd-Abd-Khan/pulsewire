# AI & RAG Intelligence Engine

PulseWire 2.0 isolates all embedding inference, vector persistence, RAG orchestration, prompt-injection defense, and LLM generation inside the internal Python FastAPI service ([ai-service/](../ai-service/)), accessed exclusively by `backend-node/` via `X-Internal-Secret`.

---

## 1. Models & Storage

- **Embeddings ([embeddings.py](../ai-service/app/services/embeddings.py)):** Lazy-loaded, thread-safe `SentenceTransformerEmbeddingService` using `sentence-transformers/all-MiniLM-L6-v2` (`384`-dimensional L2-normalized vectors via `normalize_embeddings=True`). Sets `HF_HUB_DISABLE_XET=1` by default for reliable HTTPS downloads.
- **Vector Store ([vector_store.py](../ai-service/app/services/vector_store.py)):** Persistent `ChromaVectorRepository` (`chromadb.PersistentClient` at `CHROMA_PERSIST_DIR`, collection `pulsewire_articles`, `"hnsw:space": "cosine"`).
  - Enforces embedding-model consistency in collection metadata on startup (raising `RuntimeError` on mismatch).
  - Maintains `O(1)` health counters (`indexedChunksCount`, `indexedArticlesCount`) backed by an atomic `{collection}.stats.json` sidecar file, scanning metadata only once if missing or out of sync with `collection.count()`.
- **LLM Generation ([gemini_client.py](../ai-service/app/services/gemini_client.py)):** Official `google-genai` SDK (`GoogleGeminiService`) targeting `gemini-3.5-flash-lite` (`temperature=0.2`, `max_output_tokens=700`, `timeout=20.0s`, `max_retries=1`), with error classification (`GeminiConfigError`, `GeminiRateLimitError`, `GeminiTimeoutError`, `GeminiUnavailableError`) and automatic secret redaction.

---

## 2. Article Extraction, Cleaning & Chunking

Implemented in [chunking.py](../ai-service/app/services/chunking.py) and [ingestion.py](../ai-service/app/services/ingestion.py):

1. **Sanitization (`clean_html_and_normalize_text`):** Uses BeautifulSoup (`html.parser`) to decompose `<script>`, `<style>`, and `<noscript>` tags, preserves block line breaks, strips GNews `[+N chars]` markers, normalizes whitespace, and deduplicates repeated lines.
2. **Canonical Representation (`normalize_article_for_rag`):** Combines `Title / Summary / Body` (skipping summary if already contained in content), evaluates `has_full_content` (`hasFullContent && body_chars >= 450`), records preview limitations when truncated, and generates a 24-char SHA-256 `content_hash`.
3. **Chunking (`split_text_into_chunks`):** Splits normalized text on sentence boundaries into `900`-character chunks with `150`-character overlap (falling back to word splits for oversized single sentences). Deterministic IDs follow `{article_id}::chunk::{chunk_index:04d}`.
4. **Idempotent Ingestion (`ArticleIngestionService`):** Checks existing `content_hash` in ChromaDB; unchanged articles are skipped (`unchangedCount`), while updated or new articles atomically delete prior chunks for that `article_id` and upsert new embeddings.

---

## 3. Core AI & RAG Workflows

### Ask the Article (`POST /internal/ai/ask-article`)
Implemented in [rag_service.py](../ai-service/app/services/rag_service.py) (`ask_article`):
- **Insufficient Content (`< 30` chars):** Returns `retrievalMode: "insufficient-context"` immediately without calling Gemini.
- **Direct Context (`<= 1800` chars):** Uses the normalized article directly (`retrievalMode: "direct-context"`, `mode: "gemini-direct"`) to avoid redundant vector round-trips on short previews.
- **Long-Article RAG (`> 1800` chars):** Ingests the article into ChromaDB and runs `RetrievalService.retrieve(..., article_id=request.article.id, min_relevance_score=-1.0)` (`retrievalMode: "article-rag"`, `mode: "gemini-rag"`), isolating vector retrieval strictly to that single article.
- Detects insufficient-evidence answers via `_INSUFFICIENT_MARKERS` and returns grounded `citations` plus an `EvaluationSummary`.

### Discover News (`POST /internal/ai/discover`)
Implemented in `rag_service.py` (`discover_news`) and [retrieval.py](../ai-service/app/services/retrieval.py):
- Ingests any `seedArticles` warmed from Express's `ArticleCache` (if cold, Express first fetches a seed feed via `news.service.ts`).
- Embeds the user query and retrieves top chunks (`top_k=limit`, optional `category` filter, `min_relevance_score=0.25`, `max_chunks_per_article=2`, `max_context_chars=8000`).
- If zero chunks pass the cosine similarity threshold (`>= 0.25`), returns `mode: "gemini-rag-insufficient"`, `insufficientEvidence: true`, and `articles: []` without hallucinating.
- Otherwise synthesizes a multi-article overview with `[Source N]` citations via Gemini.

### Summarization (`POST /internal/ai/summarize`)
Implemented in [summarizer_service.py](../ai-service/app/services/summarizer_service.py):
- Supports `short` (3 concise bullets), `medium` (3 balanced bullets), and `detailed` (up to 5 bullets), defaulting to the user's saved `preferences.summaryLength` in Express.
- Calls `gemini.generate_json()` using `SUMMARIZE_SYSTEM_PROMPT`.
- **Automatic Safe Fallback:** If article body text is `< 35` chars, `GEMINI_API_KEY` is missing, or Gemini raises any `GeminiError` / malformed JSON error, `_build_extractive_bullets()` deterministically constructs grounded bullets from the article's own sentences (`mode: "extractive-fallback"`, `isFallback: true`).

### Grounding & Quality Metrics ([evaluation.py](../ai-service/app/services/evaluation.py))
Every Ask, Discover, and Summarize response includes `EvaluationSummary`:
`retrievedChunks`, `uniqueArticles`, `maxSimilarity`, `meanSimilarity`, `groundingOverlapRatio` (ratio of 4+ char answer terms present in source text), `citationCount`, `promptInjectionDetected`, and `contextChars`.

---

## 4. Security Controls in the AI Pipeline

- **Prompt-Injection Fencing ([templates.py](../ai-service/app/prompts/templates.py), [security.py](../ai-service/app/utils/security.py)):**
  - All system prompts place grounding rules in `system_instruction` and wrap untrusted article text and user queries inside `<article_context>`, `<retrieved_sources>`, and `<user_query>` XML tags.
  - `neutralize_prompt_delimiters()` escapes closing/opening boundary tags inside untrusted inputs and strips ASCII control characters.
  - `detect_prompt_injection_signals()` scans queries and contexts for heuristic override patterns (`ignore previous instructions`, `reveal system prompt`, model token markers) for evaluation telemetry.
- **SSRF Protection (`is_safe_public_http_url`):** Validates every `ArticleInput.url` in Pydantic schemas—only `http://` and `https://` URLs with public domains or public IPs are accepted; `localhost`, `.local`, `metadata.google.internal`, dotless hostnames, loopback, link-local, multicast, reserved, and private RFC1918/IPv6 ranges are rejected.
- **Server-Side Article Trust:** Express's `resolveServerSideArticle()` never trusts article text submitted in `/api/ai/ask-article` or `/api/ai/summarize` payloads; it resolves solely from server `ArticleCache`, user-owned MongoDB records, or verified ChromaDB metadata (`GET /internal/articles/{id}`).

---

## 5. Known AI Limitations

- **Preview-Limited Answers:** External free-tier news APIs frequently truncate articles before full analysis; AI answers explicitly disclaim when grounded only in preview snippets.
- **Single-Writer Embedded ChromaDB:** `chromadb.PersistentClient` writes to local files (`./data/chroma`), requiring a single Uvicorn worker (`--workers 1`) and persistent disk storage in production deployments.
- **Quota & Latency Sensitivity:** Live Gemini quality and latency depend on external Google AI Studio quotas; transient `429`/`504` failures fall back cleanly on summarization or return explicit HTTP `429`/`504` errors on RAG Q&A.
