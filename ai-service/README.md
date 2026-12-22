# PulseWire 2.0 — Python AI & RAG Service (`ai-service/`)

Internal FastAPI microservice providing HTML cleaning, overlapping chunking, Sentence Transformers embeddings, persistent ChromaDB vector storage, Google Gemini RAG synthesis, summarization, and semantic Similar News detection (`127.0.0.1:8000` by default).

> **Internal Boundary:** All `/internal/*` endpoints require `X-Internal-Secret` (`AI_INTERNAL_SECRET`) and are called exclusively by `backend-node/`. Never expose this service directly to browsers.

For full pipeline details and endpoint contracts, see the central documentation:
- [Getting Started](../docs/01-Getting-Started.md)
- [AI & RAG Pipeline](../docs/04-AI-and-RAG.md)
- [API Reference (Internal AI APIs)](../docs/06-API-Reference.md)

---

## Prerequisites & Setup

- **Python** 3.11–3.13

```bash
cd ai-service
python -m venv .venv
```

Activate the virtual environment and install dependencies:

- **Windows PowerShell:**
  ```powershell
  .\.venv\Scripts\Activate.ps1
  pip install -e ".[dev]"
  copy .env.example .env
  ```
- **macOS / Linux:**
  ```bash
  source .venv/bin/activate
  pip install -e ".[dev]"
  cp .env.example .env
  ```

---

## Environment Configuration

Configure `ai-service/.env` from [.env.example](.env.example):

- **Server & Auth:** `AI_HOST` (`127.0.0.1`), `AI_PORT` (`8000`), `AI_INTERNAL_SECRET` (16+ chars matching `backend-node/.env`), `ENVIRONMENT` (`development`), `LOG_LEVEL` (`INFO`).
- **Gemini:** `GEMINI_API_KEY` (optional; enables live Gemini generation, otherwise `/internal/ai/summarize` uses extractive fallback), `GEMINI_MODEL` (`gemini-3.5-flash-lite`), `GEMINI_TEMPERATURE` (`0.2`), `GEMINI_MAX_OUTPUT_TOKENS` (`700`), `GEMINI_TIMEOUT_SECONDS` (`20.0`), `GEMINI_MAX_RETRIES` (`1`).
- **Embeddings & ChromaDB:** `EMBEDDING_MODEL` (`sentence-transformers/all-MiniLM-L6-v2`), `CHROMA_PERSIST_DIR` (`./data/chroma`, alias `CHROMA_PERSIST_DIRECTORY`), `CHROMA_COLLECTION_NAME` (`pulsewire_articles`).
- **RAG Tuning:** `CHUNK_SIZE_CHARS` (`900`), `CHUNK_OVERLAP_CHARS` (`150`), `DIRECT_CONTEXT_MAX_CHARS` (`1800`), `RAG_TOP_K` (`6`), `RAG_MIN_RELEVANCE_SCORE` (`0.25`), `RAG_MAX_CONTEXT_CHARS` (`8000`), `MAX_INGEST_BATCH_SIZE` (`50`).

---

## Embeddings & ChromaDB Persistence

- **Lazy Model Loading:** Startup performs no network calls. The first live embedding request downloads `sentence-transformers/all-MiniLM-L6-v2` (~90 MB, `384`-dim normalized vectors) into the local HuggingFace cache (`HF_HUB_DISABLE_XET=1` is set automatically).
- **Persistent Storage:** ChromaDB writes vectors and article metadata under `CHROMA_PERSIST_DIR` (`./data/chroma`) alongside an `O(1)` `pulsewire_articles.stats.json` health sidecar. Run with a single Uvicorn worker (`--workers 1`) to avoid embedded Chroma file-lock conflicts.

---

## Startup

```powershell
# Windows PowerShell
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# macOS / Linux
.venv/bin/python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```

Verify readiness at `http://127.0.0.1:8000/health`.

---

## Testing & Verification

Automated tests use deterministic embedding/Gemini test doubles (**19 automated tests**; not live production integration tests):

```powershell
.\.venv\Scripts\python.exe -m mypy app      # 22 source files
.\.venv\Scripts\python.exe -m pytest -q    # 19 automated tests
```

Optional 30-query live Gemini RAG guardrail evaluation (requires `GEMINI_API_KEY`):

```powershell
.\.venv\Scripts\python.exe eval/rag_eval.py
```
