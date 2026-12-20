# PulseWire 2.0 — Phase 1 Completion Report

**Phase:** Phase 1 — P0 Runtime Verification, Security Hardening & AI Reliability  
**Completion Date:** 2026-12-16  
**Overall Phase Status:** **PARTIAL / CONDITIONALLY VERIFIED** — All Phase 1 code hardening, security controls, O(1) ChromaDB stats, restart recovery, health contract alignment, startup index initialization, graceful shutdown, automated regression suites (`191` total tests), live MongoDB Atlas + news + Express-to-FastAPI HTTP checks, and real `SentenceTransformer` (`all-MiniLM-L6-v2`) + persistent ChromaDB verification **PASS**. Live Gemini generation (`GEMINI_API_KEY` absent locally), live Brevo OTP email delivery, and live Google OAuth browser login remain **BLOCKED / NOT VERIFIED**.

---

## 1. Executive Summary

Phase 1 resolved the P0 runtime configuration gap between `backend-node/` and `ai-service/`, hardened Express HTTP/proxy/rate-limit security, enforced startup MongoDB index initialization before HTTP listening, added bounded-timeout graceful shutdown, eliminated ChromaDB `O(N)` metadata scans on `/health`, implemented canonical URL-verified article restart recovery across Express restarts, and aligned the public health contract (`newsProvider` + `aiService` readiness) with `frontend/`.

During live model verification, an unexpected HuggingFace `xet_get` CAS transport failure on Windows was uncovered and fixed cleanly in `ai-service/app/services/embeddings.py` (`HF_HUB_DISABLE_XET=1`), enabling verified `384`-dimensional unit-normalized inference and persistent ChromaDB storage with `sentence-transformers/all-MiniLM-L6-v2`.

Live Gemini generation tests (`ask-article`, `discover`, live Gemini summarization) could not be performed because no `GEMINI_API_KEY` is configured in OS environment variables or local `.env` files.

---

## 2. Issues Fixed

1. **Local AI Environment Wiring (`Task A1`):** Configured matching 32-byte random `AI_INTERNAL_SECRET`, `AI_SERVICE_URL=http://127.0.0.1:8000`, `AI_REQUEST_TIMEOUT_MS=25000`, `TRUST_PROXY=false`, and `RATE_LIMIT_STORE=memory` in `backend-node/.env`, and created `ai-service/.env` with matching `AI_INTERNAL_SECRET`, `EMBEDDING_MODEL`, and `CHROMA_PERSIST_DIR`. Added `CHROMA_PERSIST_DIRECTORY` alias compatibility in `ai-service/app/config.py`.
2. **Real HuggingFace Standard HTTPS Fallback (`Task A2`):** Set `HF_HUB_DISABLE_XET=1` and `HF_HUB_DISABLE_SYMLINKS_WARNING=1` lazily during `SentenceTransformer` initialization in `ai-service/app/services/embeddings.py` so model downloads succeed reliably when `cas-server.xethub.hf.co` fails, and eliminated the `get_sentence_embedding_dimension` deprecation warning.
3. **Express Security Hardening (`Task B`):**
   - Installed `helmet` and enabled strict API Content Security Policy (`default-src 'none'`, `frame-ancestors 'none'`), `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site`, `X-Content-Type-Options: nosniff`, and production-only HSTS.
   - Added Zod-validated `TRUST_PROXY` (`false | true | 0-10 | loopback/linklocal/uniquelocal | IP/CIDR`) wired to `app.set("trust proxy", ...)`.
   - Added dedicated rate limiters on `POST /api/auth/refresh` (30/15m), `GET /api/auth/google` (20/15m), and `GET /api/auth/google/callback` (20/15m), preserving existing signup/OTP/login limiters.
   - Extracted `RateLimitStoreFactory` (`RATE_LIMIT_STORE=memory`) as a clean storage boundary for future Redis integration without adding a mandatory Redis dependency.
4. **Startup Index Initialization (`Task C`):** Refactored `backend-node/src/server.ts` (`bootstrapDatabaseAndIndexes` + `startServer`) to connect MongoDB, run `ensureAuthIndexes`, and run `ensureUserDataIndexes` strictly before opening the HTTP listener (`app.listen`), failing startup clearly if index bootstrap errors.
5. **Article Restart Recovery (`Task D`):** Added `GET /internal/articles/{article_id}` in `ai-service/app/api/routes.py` (`X-Internal-Secret` protected), `get_article_metadata` in `ChromaVectorRepository`, `getArticleById` in `backend-node/src/services/aiClient.service.ts`, and persistent Chroma fallback recovery in `resolveServerSideArticle` (`backend-node/src/services/articleResolver.service.ts`) strictly enforcing `buildArticleId(recovered.url) === articleId`.
6. **O(1) ChromaDB `/health` Statistics (`Task E`):** Replaced full-collection metadata scans in `ChromaVectorRepository.stats()` with in-memory tracked counters backed by an atomic sidecar file (`{collection}.stats.json`), recovering with `0` scans across restarts and performing a single one-time rebuild only when stats are missing or mismatched against `collection.count()`.
7. **Health Contract Alignment (`Task F`):** Updated `GET /api/health` in `backend-node/src/controllers/health.controller.ts` to expose non-secret `newsProvider` and `aiService` readiness alongside `database` (with bounded `1500ms` AI probe timeout so AI outages never stall public health or news browsing), and updated `frontend/src/types/news.ts` + `Header.tsx`.
8. **Bounded Graceful Shutdown (`Task G`):** Updated `createGracefulShutdownHandler` in `backend-node/src/server.ts` to track active `net.Socket` connections, guard against duplicate signals, stop HTTP intake, close MongoDB, and force-destroy remaining sockets after `DEFAULT_SHUTDOWN_TIMEOUT_MS` (`10,000ms`).

---

## 3. Files Created and Modified

### Created
- `backend-node/tests/phase1Hardening.test.ts` — Security headers, `TRUST_PROXY`, refresh/OAuth rate limits, startup index ordering & failure, bounded shutdown timeout, and article restart recovery tests.
- `ai-service/.env` (Git-ignored local runtime config; never committed).
- `PULSEWIRE_PHASE_1_COMPLETION_REPORT.md` — This completion report.

### Modified
- `ai-service/app/config.py` — Added `AliasChoices("CHROMA_PERSIST_DIR", "CHROMA_PERSIST_DIRECTORY")`.
- `ai-service/.env.example` — Documented `CHROMA_PERSIST_DIR` / `CHROMA_PERSIST_DIRECTORY`.
- `ai-service/app/services/embeddings.py` — Added `HF_HUB_DISABLE_XET=1` & `HF_HUB_DISABLE_SYMLINKS_WARNING=1` defaults and `get_embedding_dimension` compatibility.
- `ai-service/app/services/vector_store.py` — Implemented `O(1)` sidecar-backed `stats()`, `rebuild_scans` diagnostic property, and `get_article_metadata()`.
- `ai-service/app/services/ingestion.py` — Added `get_article(article_id)`.
- `ai-service/app/api/routes.py` — Added internal `GET /internal/articles/{article_id}` route protected by `verify_internal_secret`.
- `ai-service/tests/test_chunking_and_ingestion.py` — Added `PersistentClient` restart recovery & `O(1)` `rebuild_scans == 0` stats test.
- `ai-service/tests/test_ai_endpoints.py` — Added auth & functional tests for `GET /internal/articles/{article_id}`.
- `backend-node/package.json` & `backend-node/package-lock.json` — Added `helmet`.
- `backend-node/.env.example` & `backend-node/src/config/env.ts` — Added `TRUST_PROXY` and `RATE_LIMIT_STORE` validation.
- `backend-node/.env` (Git-ignored local runtime config updated safely without altering existing secrets).
- `backend-node/src/app.ts` — Added `helmet`, `app.set("trust proxy", ...)`, and injectable `healthRouter`.
- `backend-node/src/middleware/rateLimit.middleware.ts` & `aiRateLimit.middleware.ts` — Added `RateLimitStoreFactory`, `refreshLimiter`, `googleStartLimiter`, `googleCallbackLimiter`.
- `backend-node/src/routes/auth.routes.ts` — Attached new limiters to `/refresh`, `/google`, and `/google/callback`.
- `backend-node/src/server.ts` — Implemented `bootstrapDatabaseAndIndexes`, `startServer`, and `createGracefulShutdownHandler` with socket tracking and timeout.
- `backend-node/src/services/aiClient.service.ts` — Added `getArticleById(articleId)` and `404` status mapping.
- `backend-node/src/services/articleResolver.service.ts`, `ai.service.ts`, `news.service.ts` — Added persistent Chroma metadata fallback recovery with canonical SHA-256 URL hash verification.
- `backend-node/src/controllers/health.controller.ts` & `routes/health.routes.ts` — Aligned public non-secret health contract (`database`, `newsProvider`, `aiService`).
- `backend-node/tests/health.test.ts` — Verified Helmet headers, `newsProvider`, `aiService`, and secret non-leakage on `/api/health`.
- `frontend/src/types/news.ts`, `frontend/src/components/Header.tsx`, `frontend/tests/aiFlows.test.tsx` — Added optional `aiService` badge rendering and regression test.

---

## 4. Environment Configuration Completed

*(Boolean status only — no credential or secret values printed.)*

| Variable | `backend-node/.env` | `ai-service/.env` | Notes |
|---|---|---|---|
| `MONGODB_URI` | Configured (`true`) | N/A | Existing Atlas credential preserved |
| `JWT_*` / `OTP_HMAC_SECRET` / `OAUTH_TX_SECRET` | Configured (`true`) | N/A | Existing secrets preserved |
| `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` | Configured (`true`) | N/A | Existing credentials preserved |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Configured (`true`) | N/A | Existing credentials preserved |
| `GNEWS_API_KEY` / `NEWS_API_KEY` | Configured (`true`) | N/A | Existing credentials preserved |
| `AI_SERVICE_URL` | Configured (`true`) | N/A | Points to local FastAPI (`http://127.0.0.1:8000`) |
| `AI_INTERNAL_SECRET` | Configured (`true`) | Configured (`true`) | Generated 32-byte random secret; confirmed `SECRETS_MATCH=true` |
| `AI_REQUEST_TIMEOUT_MS` | Configured (`true`) | N/A | Default `25000` |
| `TRUST_PROXY` | Configured (`true`) | N/A | Set to `false` for local dev |
| `RATE_LIMIT_STORE` | Configured (`true`) | N/A | Set to `memory` |
| `EMBEDDING_MODEL` | N/A | Configured (`true`) | `sentence-transformers/all-MiniLM-L6-v2` |
| `CHROMA_PERSIST_DIR` | N/A | Configured (`true`) | `./data/chroma` |
| `GEMINI_API_KEY` | N/A | Missing (`false`) | Required from user for live Gemini generation |

Both `backend-node/.env` and `ai-service/.env` were verified Git-ignored via `git check-ignore`.

---

## 5. Live Gemini Verification Results

- **Status:** **BLOCKED / NOT VERIFIED**
- **Reason:** No `GEMINI_API_KEY` is configured in the OS environment or `.env` files.
- **Observed Graceful Handling (Live Express + Live Python Stack):**
  - `POST /api/ai/summarize` cleanly triggered the safe extractive fallback: HTTP `200`, `mode: "extractive-fallback"`, `isFallback: true`.
  - `POST /api/ai/ask-article` returned clean HTTP `503` (`Gemini AI is not configured on the AI service.`) with zero crash and zero secret leakage.

---

## 6. Real Embedding Model Verification Results

- **Status:** **PASS**
- **Model Verified:** `sentence-transformers/all-MiniLM-L6-v2` (downloaded via standard HTTPS to local HuggingFace cache).
- **Observed Results:**
  - Weights loaded (`103/103`).
  - `EMBEDDING_DIM=384`
  - `EMBEDDING_NORM=1.000000`
  - `RETRIEVED_HITS=1`, `TOP_ID=real-tech-001`, `TOP_SCORE=0.6938`
  - Article isolation confirmed: querying `"interest rates bond yields"` scoped to `article_id="real-tech-001"` returned `ISOLATED_ARTICLE_IDS=['real-tech-001']` only.

---

## 7. ChromaDB Persistence Verification

- **Status:** **PASS**
- **Observed Results:**
  - Ingested 2 real articles into temporary `PersistentClient` directory -> `STATS_BEFORE_RESTART=(True, 2, 2)`.
  - Instantiated a fresh `ChromaVectorRepository` against the same directory (simulating service restart) -> `STATS_AFTER_RESTART=(True, 2, 2)`, `REBUILD_SCANS=0` (proving `O(1)` sidecar recovery without full-collection scan).
  - Live `uvicorn` ingestion test (`E2E_NEWS_STATUS=200` + background ingestion + `aiClient.ingestArticles`) returned `indexedCount=0, unchangedCount=1`, proving idempotent deduplication across real Express feed ingestion and Python ChromaDB persistence.
  - Automated `test_idempotent_ingestion_and_atomic_article_update` verified chunk update/shrinking and deletion return `(True, 0, 0)`.

---

## 8. Express Security Improvements

- **Status:** **PASS**
- **Implemented & Verified:**
  - Helmet headers active across Express responses (`x-content-type-options: nosniff`, `referrer-policy: no-referrer`, `content-security-policy: default-src 'none'...`, `x-powered-by` stripped, HSTS enabled when `NODE_ENV=production`).
  - Zod-validated `TRUST_PROXY` tested with `false` (ignores spoofed `X-Forwarded-For` headers) and `1` (respects client IP per proxy hop).
  - Dedicated rate limiters verified on `POST /api/auth/refresh`, `GET /api/auth/google`, and `GET /api/auth/google/callback` returning HTTP `429` cleanly on threshold while allowing normal redirects/requests.
  - `RateLimitStoreFactory` (`RATE_LIMIT_STORE=memory`) cleanly isolates the in-memory store boundary; multi-instance deployments will need a Redis-backed `Store` adapter later (explicitly documented; not claimed implemented).

---

## 9. MongoDB Startup Index Initialization

- **Status:** **PASS**
- **Unit & Ordering Verification (`phase1Hardening.test.ts`):** Verified exact call sequence `db_connect -> ensure_auth_indexes -> ensure_user_data_indexes -> http_listen`, and verified startup aborts clearly before `listen` on index conflict or DB failure.
- **Live MongoDB Atlas Verification:** Executed `bootstrapDatabaseAndIndexes` against live MongoDB Atlas (`news_aggregator`) -> succeeded (`MONGO_BOOTSTRAPPED_WITH_INDEXES=true`) without modifying or deleting any `demo-user-01` records.

---

## 10. Article Restart Recovery Verification

- **Status:** **PASS**
- **Live Stack & Automated Verification:**
  - Cleared Express `ArticleCache` (`CACHE_CLEARED_SIZE=0`) after indexing a live fetched `Tech` article (`d35b472214da126e`) into live Python ChromaDB.
  - Called `POST /api/ai/summarize` against Express -> Express recovered the article from `GET /internal/articles/{id}`, validated canonical SHA-256 URL hash, re-warmed `ArticleCache` (`RECOVERED_CACHE_SIZE=1`), and returned HTTP `200`.
  - Automated `phase1Hardening.test.ts` verified recovery for both `POST /api/ai/ask-article` and `GET /api/news/:id`, plus `404` rejection when a recovered URL hash mismatches `articleId`.

---

## 11. Health Contract Verification

- **Status:** **PASS**
- **Express `/api/health`:** Verified returns HTTP `200` with `status: "ok"`, `database`, `newsProvider` (`configured` / `combined`), and `aiService` (`ok` / `unavailable` / `unconfigured`, bounded `1500ms` probe) leaking zero secrets or internal URLs.
- **Frontend `Header.tsx`:** Verified renders `Feed: COMBINED`, `MongoDB Connected`, and `AI Ready` / `AI Offline` while preserving public news browsing when AI is unavailable.

---

## 12. Graceful Shutdown Verification

- **Status:** **PASS**
- **Verified (`phase1Hardening.test.ts`):**
  - Clean `SIGTERM`/`SIGINT` triggers single idempotent `server.close` -> `disconnectDatabase` -> exit `0`.
  - Stalled keep-alive connections beyond `timeoutMs` trigger `closeAllConnections()`, explicit `socket.destroy()`, disconnect attempt, and exit `1`.

---

## 13. Full Test Results

- **Frontend (`cd frontend; npm run typecheck; npm run build; npm test`):**
  - Typecheck & Vite production build: **PASS** (`0` errors).
  - Vitest: **PASS** — **3 test files passed, 15 tests passed, 0 failed, 0 skipped**.
- **Express Backend (`cd backend-node; npm run typecheck; npm run build; npm test -- --runInBand`):**
  - Typecheck & `tsc` build: **PASS** (`0` errors).
  - Jest: **PASS** — **27 test suites passed, 162 tests passed, 0 failed, 0 skipped**.
- **Python AI Service (`cd ai-service; .venv\Scripts\python.exe -m pytest -v; .venv\Scripts\python.exe -m mypy app tests`):**
  - Pytest: **PASS** — **14 tests passed, 0 failed, 0 skipped**.
  - Mypy: **PASS** — **Success: no issues found in 26 source files**.
- **Total Automated Suite Count Across All Stacks:** **191 / 191 passed (0 failed, 0 skipped)**.

---

## 14. Live Tests vs Mocked Tests

| Capability | Verification Type | Status |
|---|---|---|
| Sentence Transformers (`all-MiniLM-L6-v2`) & Persistent ChromaDB | **Live local execution** | **PASS** |
| Express `bootstrapDatabaseAndIndexes` on MongoDB Atlas | **Live Atlas execution** | **PASS** |
| Live Combined News Feed (`GET /api/news`) + Outage Resilience | **Live GNews + NewsAPI HTTP** | **PASS** |
| Live FastAPI `/health` + Express `/api/health` + Express ↔ FastAPI `X-Internal-Secret` Recovery & Summarize Fallback | **Live cross-process HTTP** | **PASS** |
| Gemini API generation (`ask-article`, `discover`, Gemini `summarize`) | Automated **Mocked** / Live **Unconfigured** | **BLOCKED (Live)** / **PASS (Mocked)** |
| Brevo transactional OTP email send & Google OAuth browser consent callback | Automated **Mocked** / Live **Manual** | **NOT VERIFIED (Live)** / **PASS (Mocked)** |
| Auth JWT, OTP, OAuth, Bookmarks, History, Security Headers, Trust Proxy, Shutdown, UI | Automated Jest / Pytest / Vitest (**Mocked** DB/HTTP) | **PASS** |

---

## 15. Remaining Blockers and Manual Verification Requirements

1. **Gemini API Key Required (`BLOCKED` for live LLM test):** Add a valid `GEMINI_API_KEY` to `ai-service/.env` and run live smoke checks for `POST /api/ai/summarize`, `POST /api/ai/ask-article`, and `POST /api/ai/discover` (verifying `mode: "gemini"`, `mode: "gemini-direct"`, `mode: "gemini-rag"`, real citations, and insufficient-evidence handling).
2. **Manual Browser Verification Needed (`NOT VERIFIED` live):** Start `ai-service`, `backend-node`, and `frontend` locally (`npm run dev`), complete one real signup/OTP flow via Brevo email inbox and one real Google OAuth consent redirect flow in Chrome to confirm live third-party provider roundtrips.
3. **Multi-Instance Rate-Limit Store Limitation:** `RATE_LIMIT_STORE=memory` remains single-instance only; horizontal scaling in Module 10 will require plugging a Redis store into `createRateLimitStoreFactory`.

---

## 16. Boundary & Scope Confirmations

- **Legacy `backend/` and Existing Database Records Untouched:** Verified via `git status` (`backend/` shows zero modifications) and zero destructive Atlas or `demo-user-01` operations occurred.
- **No `.env` Secrets Exposed:** Checked all command outputs and report contents; neither `.env` values nor API keys/URIs/internal secrets were printed or committed, and `git check-ignore` confirmed both `backend-node/.env` and `ai-service/.env` remain ignored.
- **No Git Commit or Push Performed:** All existing uncommitted working tree changes from prior stages remain preserved intact.
