# PulseWire 2.0 — Baseline Protection & Verification Report

**Verification Timestamp:** 2026-12-05T01:40+05:30  
**Scope:** Read-only pre-migration baseline protection and verification of existing PulseWire (`React + TypeScript + Vite` frontend, `Python + FastAPI` backend, `MongoDB Atlas`, `GNews API v4`).  
**State Mutation:** Zero source files modified, zero dependencies changed, zero `.env` values modified, zero MongoDB writes/deletes executed.

---

## 1. Git Status and Branch Information

- **Current Branch:** `main` (tracking `origin/main`, up to date with `origin/main` at commit `f82c1ea`)
- **Configured Remote (`origin`):** `https://github.com/Mohd-Abd-Khan/quantiphi-vibe-coding.git` (fetch & push)
- **Existing Git Tags:** None (`git tag -l` returned empty)
- **Recent Commits:**
  - `f82c1ea` — `Clarify .venv backend startup and test commands in README`
  - `3e04474` — `Fix MongoDB Atlas cold-start timeout and GNews rate-limit throttling`
  - `0dd0b01` — `Final assessment submission: README, expanded tests, and cleanup`
  - `3f5f6e8` — `Implement full-stack news feed, persistence, summarizer, and chatbot features`
  - `a351a1b` — `Initial project setup and backend API foundation`
- **Working Tree / Uncommitted Changes:**
  - **Tracked files modified:** None
  - **Untracked files present prior to this report:**
    - `PULSEWIRE_BACKEND_TECHNICAL_AUDIT.md` (created in the preceding Phase 1 audit)
  - **New untracked file created in this step:**
    - `PULSEWIRE_BASELINE_VERIFICATION.md` (this report)
- **Baseline Protection Recommendation:**
  - Because untracked report files exist in the working tree, **approval is requested** before committing the audit/baseline reports (or leaving them untracked) and creating the Git tag `pulsewire-pre-migration-baseline` on `main`.

---

## 2. Application Startup Results

Both application servers started cleanly on localhost during verification and were stopped cleanly afterward:

- **Backend Startup:**
  - Command: `cd backend; .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`
  - Result: Started cleanly and served requests on `http://127.0.0.1:8000`.
- **Frontend Startup:**
  - Command: `cd frontend; npm run dev -- --host 127.0.0.1 --port 5173`
  - Result: Vite dev server started cleanly on `http://127.0.0.1:5173`. `GET http://127.0.0.1:5173/` returned HTTP `200` with `PulseWire` HTML shell.

---

## 3. API Health Check & Live Read-Only Endpoint Verification

All checks below were executed against the running servers (strictly read-only against MongoDB Atlas):

| Check | URL / Endpoint | HTTP Status | Observed Output |
| --- | --- | --- | --- |
| Frontend Root | `GET http://127.0.0.1:5173/` | `200` | Valid HTML containing `PulseWire` |
| Health (Direct) | `GET http://127.0.0.1:8000/api/health` | `200` | `status: "ok"`, `database.status: "connected"`, `newsProvider: {status: "configured", provider: "gnews"}`, `demoUserId: "demo-user-01"` |
| Health (Vite Proxy) | `GET http://127.0.0.1:5173/api/health` | `200` | Identical to direct check (proxy to `:8000` verified) |
| Live News Page 1 | `GET /api/news?category=Tech&page=1&limit=3` | `200` | `count=3`, `provider="gnews"`, `hasMore=True` |
| Live News Page 2 | `GET /api/news?category=Tech&page=2&limit=3` | `200` | `count=3`, `overlap=0` (no duplicates with page 1) |
| Article Detail | `GET /api/news/{id}` | `200` | Returned matching normalized `Article` |
| Extractive Summarizer | `POST /api/news/{id}/summarize` | `200` | `bullets=3`, `mode="simulated-ai"` |
| Ask This Article | `POST /api/chat/article` | `200` | `mode="simulated-context-qa"`, `answer_len=330` |
| Conversational Discovery | `POST /api/chat/discover` | `200` | `interpretedCategory="Tech"`, `count=3`, `mode="simulated-query-interpreter"` |
| Bookmarks (Read) | `GET /api/bookmarks` | `200` | `count=1` from MongoDB Atlas |
| Reading History (Read) | `GET /api/history` | `200` | `count=3` from MongoDB Atlas |

---

## 4. Backend Test Results

- **Command:** `cd backend; .\.venv\Scripts\python.exe -m pytest -v`
- **Framework & Environment:** `pytest 9.2.0` (`Python 3.13.5` inside `backend\.venv`), using `mongomock` and `unittest.mock.AsyncMock` (no real DB or external API mutations).
- **Summary:**
  - **Total tests:** `11`
  - **Passed:** `11`
  - **Failed:** `0`
  - **Skipped:** `0`
  - **Duration:** `3.42s`
- **Test Cases Passed:**
  1. `test_health_endpoint`
  2. `test_get_news_normalizes_and_deduplicates_gnews`
  3. `test_get_news_supports_newsapi_and_removes_placeholder`
  4. `test_get_news_invalid_category_returns_400`
  5. `test_get_news_missing_key_returns_503`
  6. `test_get_news_upstream_failure_returns_502`
  7. `test_summarize_returns_exactly_three_bullets`
  8. `test_bookmarks_and_history_persistence_and_deduplication`
  9. `test_database_unavailable_handled_gracefully`
  10. `test_article_chatbot_and_conversational_discovery`
  11. `test_get_article_detail_and_chat_edge_cases`
- **Environment Notes / Warnings:**
  - Running bare global `pytest` outside `backend\.venv` fails with `ModuleNotFoundError: No module named 'mongomock'`; tests must be invoked via `backend\.venv\Scripts\python.exe -m pytest -v`.
  - Non-fatal warning emitted: `StarletteDeprecationWarning: Using httpx with starlette.testclient is deprecated; install httpx2 instead.`

---

## 5. Frontend Build Results

- **Command:** `cd frontend; npm run build` (`tsc -b && vite build`)
- **Result:** **Passed** (`exit code 0`, `built in 586ms`, `2210 modules transformed`)
- **Artifacts Generated (gitignored under `frontend/dist/`):**
  - `dist/index.html` (`0.85 kB`)
  - `dist/assets/index-DuzU1qzy.css` (`30.79 kB`)
  - `dist/assets/index-A9qA4qJj.js` (`261.16 kB`)
- **Frontend Automated Tests:** None exist in `frontend/` (`package.json` defines `dev`, `build`, and `preview` scripts only).

---

## 6. MongoDB Connectivity Status

- **Status:** `connected` (verified live via `/api/health`, `GET /api/bookmarks`, and `GET /api/history`)
- **Database:** `news_aggregator` on MongoDB Atlas (`mongodb+srv://`, TLS via `certifi`)
- **Collections Verified (Read-Only):**
  - `bookmarks`: `1` existing document for `demo-user-01`
  - `reading_history`: `3` existing documents for `demo-user-01`
- **Write Operations (`POST`/`DELETE`) Against Live Atlas:** Intentionally **not executed** during this baseline step to comply with non-destructive rules (covered by `pytest` with `mongomock`).

---

## 7. Existing Feature Verification Matrix

| # | Feature | Baseline Classification | Evidence & Notes |
| --- | --- | --- | --- |
| 1 | **News aggregation** | **Verified working** | Live GNews API returned 3 normalized `Tech` articles (`200`); NewsAPI path verified in `pytest` mock. |
| 2 | **Category-based feeds** | **Verified working** (API/build); **Implemented but not verified** (live UI click) | `Tech` verified live (`200`); `Finance` verified in `pytest`; `CategoryBar.tsx` compiled cleanly; live browser click not executed (`DevToolsActivePort` missing). |
| 3 | **Pagination** | **Verified working** | Live `page=1` (`hasMore=True`) and `page=2` (`count=3`, `overlap=0`) verified against GNews. |
| 4 | **Infinite scrolling** | **Implemented but not verified** | `useInfiniteScroll.ts` (`IntersectionObserver`) + `App.tsx` compiled cleanly; live browser scroll trigger could not be tested without Chrome remote debugging. |
| 5 | **Article reading mode** | **Implemented but not verified** | `ReadingModal.tsx` compiled cleanly and underlying `/api/news/{id}` returned `200`; live browser modal interaction not executed. |
| 6 | **Bookmarks** | **Verified working** (read live + full CRUD in `pytest`) | Live `GET /api/bookmarks` returned `200` (`count=1`); `POST`/`DELETE`/duplicate prevention verified in `pytest` (`mongomock`). Live Atlas write skipped to preserve DB state. |
| 7 | **Reading history** | **Verified working** (read live + upsert in `pytest`) | Live `GET /api/history` returned `200` (`count=3`); `POST` upsert verified in `pytest` (`mongomock`). Live Atlas write skipped to preserve DB state. |
| 8 | **Extractive summarizer** | **Verified working** | Simulated rule-based extractive scorer (`summarizer.py`) returned 3 bullets live (`200`, `mode="simulated-ai"`). *Does not use Gemini or an LLM.* |
| 9 | **Ask the Article chatbot** | **Verified working** | Simulated rule/keyword Q&A (`chat_service.py`) returned grounded answer live (`200`, `mode="simulated-context-qa"`). *Does not use Gemini or RAG.* |
| 10 | **Discover News chatbot** | **Verified working** | Simulated query parser (`interpret_discovery_query`) mapped `"Find recent artificial intelligence news"` → `Tech` + live GNews search (`200`, `count=3`, `mode="simulated-query-interpreter"`). *Does not use ChromaDB or Sentence Transformers.* |
| 11 | **MongoDB persistence** | **Verified working** | Live Atlas connection (`connected`), read queries (`200`), and `pytest` `mongomock` persistence all verified. |
| 12 | **API caching** | **Partially implemented** | GNews has 60s `_feed_cache` (unbounded dict) + `ArticleCache` (max 1000) + frontend summary cache; **NewsAPI has no feed cache**. |
| 13 | **Outbound API request spacing/rate limiting** | **Partially implemented** | GNews has `_gnews_lock` + `1.15s` spacing; **NewsAPI has no spacing** and **no inbound API rate limiting** exists. |

*(Additional planned Phase 2+ features such as JWT Authentication, Users collection, Sentence Transformers, ChromaDB, and Google Gemini API are **Not implemented** in this baseline.)*

---

## 8. Issues or Blockers

1. **Automated Browser Verification Unavailable (`DEVTOOLS_PORT_EXISTS=False`):** Chrome remote debugging (`chrome://inspect/#remote-debugging`) is not enabled on the host, so interactive DOM workflows (infinite scroll trigger, modal open/close, UI button clicks) were not tested in a live Chrome instance during this pass.
2. **Untracked Documentation Files in Working Tree:** `PULSEWIRE_BACKEND_TECHNICAL_AUDIT.md` and `PULSEWIRE_BASELINE_VERIFICATION.md` are currently untracked in Git; commit/tag decision is pending user approval before Phase 2.
3. **Global vs. `.venv` Python Path:** Running `pytest` without `backend\.venv` fails due to missing `mongomock` in the global Python environment.

---

## 9. Current Project Structure Summary

- `backend/app/main.py` — FastAPI app, CORS, global 500 handler, `/api/health`, router registration
- `backend/app/config.py` — `.env` loader (`Settings`, `get_settings`)
- `backend/app/database.py` — PyMongo singleton, Atlas `certifi` TLS, index setup (`bookmarks`, `reading_history`), `check_database_health`
- `backend/app/models.py` — Pydantic v2 schemas (`Article`, `PaginatedNewsResponse`, `Summarize*`, `SavedArticleRecord`, `HistoryRecord`, `ArticleChat*`, `DiscoverChat*`)
- `backend/app/routers/` — `news.py`, `user_data.py`, `chat.py`
- `backend/app/services/` — `news_provider.py`, `article_resolver.py`, `summarizer.py`, `chat_service.py`
- `backend/tests/test_api.py` — 11 FastAPI integration tests
- `frontend/src/` — React 19 + TypeScript + Vite + Tailwind CSS v4 (`App.tsx`, `api/client.ts`, `hooks/useInfiniteScroll.ts`, `types/news.ts`, `utils/format.ts`, 8 UI components)
- Root docs — `README.md`, `PULSEWIRE_BACKEND_TECHNICAL_AUDIT.md`, `PULSEWIRE_BASELINE_VERIFICATION.md`
