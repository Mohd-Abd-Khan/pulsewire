# PulseWire 2.0 — Internal AI & RAG Service (`ai-service/`)

Internal FastAPI service providing article ingestion, local Sentence Transformers embeddings, persistent ChromaDB vector storage, Gemini-powered grounded Q&A, multi-article RAG news discovery, and adaptive summarization.

> **Security Boundary:** This service is strictly internal and accepts requests only from `backend-node/` via `X-Internal-Secret` (`AI_INTERNAL_SECRET`). It is never exposed directly to the browser frontend.

## Architecture

- **Configuration (`app/config.py`):** Pydantic Settings (`AISettings`) reading `.env` lazily.
- **Chunking & Normalization (`app/services/chunking.py`):** HTML stripping (BeautifulSoup), truncation-marker removal, line deduplication, overlapping sentence-aware chunking, and deterministic chunk IDs (`{article_id}::chunk::{index:04d}`).
- **Embeddings (`app/services/embeddings.py`):** Thread-safe lazy initialization of `SentenceTransformer` (defaults to `sentence-transformers/all-MiniLM-L6-v2`) with consistent dimensionality verification. Note: first live embedding run downloads model weights into the local HuggingFace cache; startup itself performs zero network downloads.
- **Vector Store (`app/services/vector_store.py`):** Persistent `ChromaVectorRepository` (`hnsw:space: cosine`) storing chunk metadata (`article_id`, `title`, `url`, `source`, `category`, `published_at`, `chunk_index`, `content_hash`) and supporting atomic replacement on update or deletion.
- **RAG & Summarization (`app/services/rag_service.py`, `app/services/summarizer_service.py`):**
  - **Ask the Article:** Uses direct article context for concise pieces (`<= DIRECT_CONTEXT_MAX_CHARS`) and article-isolated ChromaDB retrieval (`where={"article_id": ...}`) for long stories.
  - **Discover News:** Multi-article vector retrieval across ChromaDB with optional category filter, diversity caps, similarity threshold, and Gemini synthesis with source citations.
  - **Summarization:** Uses official `google-genai` SDK with `short` / `medium` / `detailed` length targets and falls back safely to sentence extraction strictly from article text if content is minimal or Gemini is unavailable.
- **Security & Cost Controls (`app/utils/security.py`, `app/prompts/templates.py`):** System/data separation (`system_instruction` + `<article_context>` / `<retrieved_sources>` delimiters), delimiter neutralization against prompt injection, SSRF URL filtering, context char caps, timeouts, and secret redaction.

## Setup & Local Execution

```bash
cd ai-service
uv venv --python 3.13 .venv
uv pip install --python .venv\Scripts\python.exe -e ".[dev]"
```

Configure `ai-service/.env` based on [ai-service/.env.example](.env.example), then run:

```bash
.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

## Endpoints

- `GET /health` — Lightweight service, embedding, Gemini config, and ChromaDB readiness status.
- `POST /internal/articles/ingest` — Batch clean, chunk, embed, and upsert normalized articles (`X-Internal-Secret` required).
- `DELETE /internal/articles/{article_id}` — Remove indexed chunks for an article (`X-Internal-Secret` required).
- `POST /internal/ai/ask-article` — Grounded single-article Q&A (`X-Internal-Secret` required).
- `POST /internal/ai/discover` — Multi-article RAG discovery (`X-Internal-Secret` required).
- `POST /internal/ai/summarize` — Gemini summarization with safe extractive fallback (`X-Internal-Secret` required).

## Verification

```bash
cd ai-service
.venv\Scripts\python.exe -m pytest -v
.venv\Scripts\python.exe -m mypy app tests
```
