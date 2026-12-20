# PulseWire 2.0 — Comprehensive Project Audit, Completion Assessment & Remaining Phase Roadmap

**Audit Date:** 2026-12-16  
**Repository Scope Audited:** `frontend/`, `backend-node/`, `ai-service/` (Legacy `backend/` inspected read-only where contract context required, completely untouched)  
**Target Architecture:** `React Frontend (Vite + TypeScript) → Express Backend (Node.js + TypeScript) → Python AI/RAG Service (FastAPI + Gemini + Sentence Transformers + ChromaDB)` + `MongoDB Atlas`

---

## 1. Executive Summary

### Current Project Condition
PulseWire 2.0 has successfully migrated core capabilities away from the legacy FastAPI monolith into the approved three-tier architecture (`frontend/` → `backend-node/` → `ai-service/`). **Modules 1–4** (Live News Engine, Authentication & Preferences, Bookmarks & Reading History, and AI + RAG Engine) are implemented cleanly, pass typechecks/builds, and pass **182 automated tests** (`14` Vitest + `155` Jest + `13` Pytest) using mocked external providers and mocked/ephemeral AI models.

However, **core local AI configuration and live AI validation remain unfinished**: `backend-node/.env` currently lacks `AI_SERVICE_URL` and `AI_INTERNAL_SECRET`, `ai-service/.env` does not exist yet, and neither live Gemini API calls nor real `SentenceTransformer` model execution have been verified end-to-end. In addition, **Modules 5–8** (News Intelligence, Personalized Recommendations, In-App Notifications, Reading Analytics Dashboard) have zero implementation, **Module 9** (UI/UX & Dark Mode) has partial theme/contract gaps, and **Module 10** (Docker, CI/CD, security hardening, browser E2E) has not started.

### Overall Completion Metrics (Feature-Level Evidence)
- **Total Audited Scope (Modules 1–10):** **84 distinct capabilities**
- **Verified Complete:** `42` capabilities
- **Partial (Mocked External Verification / Config / UI Gaps):** `14` capabilities (`0.5` weight each)
- **Missing:** `28` capabilities
- **Weighted Completion Percentage:** **`58.3%`** (`49.0 / 84`)
- **Remaining Work Percentage:** **`41.7%`** (`35.0 / 84` equivalent work)

*(Note: Measuring **Modules 1–4 only**, code implementation is `~94%` complete—39 complete, 5 partial out of 44 items—with the remaining delta being live external credential verification and local `.env` wiring.)*

### Major Strengths
- Clean architectural boundaries across `frontend/`, `backend-node/`, and `ai-service/` with zero contamination of legacy `backend/`.
- Strong authentication & token security in Express: `bcryptjs` (cost 12), HMAC-SHA256 email OTP with cooldown/hourly limits, refresh-token SHA-256 hashing + family reuse detection inside MongoDB transactions, and OAuth 2.0 Authorization Code + PKCE S256 + nonce validation.
- Strict user isolation on `/api/users/*`, `/api/bookmarks/*`, `/api/history/*`, and `/api/ai/*` deriving identity exclusively from verified `req.user.id`.
- Prompt-injection delimiter separation, SSRF URL guards, deterministic chunk IDs (`{article_id}::chunk::{index:04d}`), and safe extractive fallback on Gemini failure in `ai-service/`.

### Major Blockers
1. **Unwired Local AI Runtime (`P0`):** `ai-service/.env` is missing and `backend-node/.env` has `AI_SERVICE_URL=false` / `AI_INTERNAL_SECRET=false`, so Express `/api/ai/*` returns `503` at runtime until configured.
2. **Unverified Live AI & Third-Party E2E Flows (`P0`):** Live Gemini generation (`GEMINI_API_KEY`), first-run HuggingFace weight download (`sentence-transformers/all-MiniLM-L6-v2`), live Brevo OTP delivery, and live Google OAuth browser login have not been exercised end-to-end.
3. **Missing Production Hardening & DevOps Infrastructure (`P0`/`P2`):** Express lacks HTTP security headers (`helmet`) and `trust proxy` configuration, `ArticleCache` is process-volatile for unbookmarked feed items across restarts, and the repository contains zero Dockerfiles, `docker-compose.yml`, or GitHub Actions workflows.

---

## 2. Verified Completed Modules

### Module 1 — Live News Engine (`100%` — 10/10 verified)
- **Implemented Features:** Dual-provider aggregation (GNews API v4 + NewsAPI v2) across `Tech`, `Finance`, `Global`, and `Sports`; SHA-256 URL hashing (`sha256(url.trim().toLowerCase())[:16]`); deduplication & `[Removed]` filtering; newest-first sorting; bounded over-fetch pagination with `hasMore`; `60s` combined feed cache; concurrency-safe GNews `1.15s` spacing & NewsAPI `429` cooldown + in-flight coalescing; `GET /api/news` & `GET /api/news/:id`.
- **Key Files:** `backend-node/src/services/gnews.provider.ts`, `newsapi.provider.ts`, `news.service.ts`, `articleCache.service.ts`, `articleResolver.service.ts`, `backend-node/src/utils/articleNormalization.ts`, `backend-node/src/controllers/news.controller.ts`, `backend-node/src/routes/news.routes.ts`.
- **Verification:** Passed `articleNormalization.test.ts`, `gnewsProvider.test.ts`, `newsApiProvider.test.ts`, `combinedNewsService.test.ts`, `newsRoutes.test.ts`; **live verification** executed via `GET /api/news?category=Tech&page=1&limit=2` returning HTTP `200`, `provider: "combined"`, `gnews: ok (4)`, `newsapi: ok (4)`.
- **Known Limitations:** NewsAPI `general` (`Global`) is country-scoped (`us` default), and combined pagination across live shifting external feeds cannot guarantee strict cross-page stability.

### Module 2 — Authentication & User Management (`91.7%` — 10 complete, 2 partial for live external flows)
- **Implemented Features:** Local signup/login/verify-email/resend-otp/refresh/logout; MongoDB transactional OTP verification & refresh-token rotation with family-wide reuse revocation; Google OAuth 2.0 + PKCE + nonce with 4 account-resolution paths (existing Google, existing verified local link preserving password, unverified local collision override, new user); protected `GET /api/auth/me`, `PATCH /api/users/me`, `PATCH /api/users/me/preferences`; React in-memory JWT store, single-flight refresh retry, `AuthContext`, Login/Signup/OTP/OAuth Callback/Profile UI.
- **Key Files:** `backend-node/src/controllers/{auth,googleOAuth,users}.controller.ts`, `backend-node/src/services/{jwt,token,otp,brevo,googleOAuth,googleAccount}.service.ts`, `backend-node/src/repositories/{user,refreshToken,otp}.repository.ts`, `backend-node/src/config/authIndexes.ts`, `frontend/src/context/AuthContext.tsx`, `frontend/src/api/client.ts`, `frontend/src/components/{auth/*,profile/ProfilePreferencesView.tsx}`.
- **Verification:** Passed Jest auth/OAuth/users/repository suites with mocked MongoDB/HTTP/Google clients and Vitest `authClient.test.ts` & `authFlows.test.tsx`. MongoDB Atlas live connection verified via `GET /api/health` (`database.status: "connected"`).
- **Remaining Limitations:** Live Brevo email sending and live browser Google OAuth consent callback remain **NOT VERIFIED** against external servers; `/api/auth/refresh` and `/api/auth/google*` lack Express rate limiters; `express-rate-limit` uses in-memory storage.

### Module 3 — Bookmarks & Reading History (`100%` — 7/7 verified)
- **Implemented Features:** JWT-protected `GET/POST /api/bookmarks`, `DELETE /api/bookmarks/:id`, `GET/POST /api/history`; strict `req.user.id` query scoping; concurrent `E11000` race handling; SHA-256 fallback verification; legacy index preservation (`uniq_user_bookmark`, `user_bookmarks_recent`, `uniq_user_history`, `user_history_recent`); isolation from legacy `demo-user-01`; React `SavedView` & `ReadingModal` integration with explicit error states that never collapse into empty states.
- **Key Files:** `backend-node/src/config/userDataIndexes.ts`, `backend-node/src/models/userData.model.ts`, `backend-node/src/repositories/userData.repository.ts`, `backend-node/src/services/userData.service.ts`, `backend-node/src/controllers/userData.controller.ts`, `backend-node/src/routes/userData.routes.ts`, `frontend/src/components/SavedView.tsx`, `frontend/src/App.tsx`.
- **Verification:** Passed `userDataIndexes.test.ts` (4 tests), `userDataRoutes.test.ts` (11 tests), and `frontend/tests/authFlows.test.tsx` bookmark/history/503 error tests. Live Atlas database ping succeeded without performing test writes.

### Module 4 — AI + RAG Intelligence Engine (`90.0%` — 12 complete, 3 partial)
- **Implemented Features:** Dedicated FastAPI service (`ai-service/`); `X-Internal-Secret` authentication; BeautifulSoup HTML normalization & sentence-aware overlapping chunker with `{article_id}::chunk::{idx:04d}`; ChromaDB persistent vector repository with model compatibility checks; idempotent article ingestion, update & deletion; Ask the Article (direct-context for concise articles, `article_id`-filtered RAG for long articles, insufficient-evidence detection, citations); Discover News multi-article RAG with category filter, diversity caps, relevance threshold & citations; Gemini summarization (`short`/`medium`/`detailed`, honoring user `summaryLength`) with safe extractive fallback; SSRF guards & prompt-injection delimiter escaping; Express `/api/ai/{health,ask-article,discover,summarize}`, per-user rate limiter, and non-blocking feed ingestion; Frontend UI with citations, fallback badges, retry, and duplicate-submit protection.
- **Key Files:** `ai-service/app/{config,container,main,schemas}.py`, `ai-service/app/api/routes.py`, `ai-service/app/prompts/templates.py`, `ai-service/app/utils/security.py`, `ai-service/app/services/{chunking,embeddings,vector_store,ingestion,retrieval,gemini_client,rag_service,summarizer_service,evaluation}.py`; `backend-node/src/{controllers,routes,validators}/ai.*`, `backend-node/src/services/{aiClient,ai}.service.ts`, `backend-node/src/middleware/aiRateLimit.middleware.ts`; `frontend/src/components/{ArticleChatbot,DiscoveryChat,ArticleCard,ReadingModal}.tsx`.
- **Verification:** Python `pytest` (13/13), `mypy` (0 errors in 26 files), Express `aiRoutes.test.ts` (5/5), Frontend `aiFlows.test.tsx` (2/2) all pass using mocked Gemini and `DeterministicTestEmbeddings`. Live `uvicorn` FastAPI `/health` and cross-process Express `aiClient.getHealth()` → live FastAPI `/health` succeeded over local TCP (`200 OK`).
- **Remaining Limitations:** Live Gemini API responses, live SentenceTransformer download/inference, and populated `.env` wiring between `backend-node` and `ai-service` are **NOT VERIFIED** live.

---

## 3. Partially Completed Features

| Feature | Current State | Exact Missing Work |
|---|---|---|
| **Live AI Runtime Wiring & Verification** | All code and mocked tests pass; cross-process `/health` verified with temp test secrets. | Create `ai-service/.env` (`GEMINI_API_KEY`, `AI_INTERNAL_SECRET`), set `AI_SERVICE_URL` + `AI_INTERNAL_SECRET` in `backend-node/.env`, verify first SentenceTransformer download and live Gemini calls. |
| **Live External Auth Verification (Brevo / Google OAuth)** | Fully implemented and unit-tested with mocks; credentials present in `backend-node/.env`. | Manual/staging verification of real Brevo OTP email delivery and real browser Google OAuth sign-in/callback handoff. |
| **Dark / Light / System Theme (`Module 9`)** | `utils/theme.ts`, `index.css`, `Header`, `CategoryBar`, `DiscoveryChat`, `auth/*`, `ProfilePreferencesView` support `dark:`. | Add `dark:` classes to `ArticleChatbot.tsx`, `ArticleSkeleton.tsx`, `ReadingModal.tsx`, `SavedView.tsx`, and card surfaces/text in `ArticleCard.tsx`; add live `matchMedia` change listener for `"system"`. |
| **Health & AI Diagnostics UI Contract (`Module 9`/`10`)** | `backend-node/src/controllers/health.controller.ts` returns DB health only; `frontend/src/api/client.ts` defines unused `getAiHealth()`. | Expose safe non-secret `newsProvider` / `aiService` readiness flags cleanly in `/api/health` or wire `getAiHealth()` diagnostics badge safely for signed-in users. |
| **Preference-Driven Feed Personalization (`Module 6`)** | User preferences (`preferredCategories`, `defaultCategory`, `preferredTopics`) persist in MongoDB and initialize `activeCategory` + highlight chips. | No personalized recommendation endpoint, behavioral scoring, topic matching, or cold-start feed ranking exists. |
| **Keyboard Accessibility & Responsive Polish (`Module 9`)** | Modals have `role="dialog"` and `Escape` close; forms have labels; grids have `sm/md/lg` breakpoints. | Focus trapping/restoration inside `ReadingModal`, mobile drawer/overflow refinement for expanding header nav, and automated WCAG/a11y audit missing. |
| **Startup Index Bootstrap & Shutdown (`Module 10`)** | Indexes ensure lazily on first repo query; `SIGTERM`/`SIGINT` calls `server.close` + `disconnectDatabase`. | Call `ensureAuthIndexes` & `ensureUserDataIndexes` on startup connect; add HTTP shutdown timeout/force-close guard; add `/ready` vs `/live` semantics if needed. |

---

## 4. Missing Features

### Module 5 — News Intelligence (0% — exclude sentiment analysis)
- Cross-provider semantic near-duplicate detection & story clustering (`vector_store` similarity beyond exact URL/headline).
- Related articles API & UI panel inside Reading Mode (`GET /api/intelligence/related/:articleId`).
- Trending topics detection & surfacing across recently ingested multi-provider corpus (`GET /api/intelligence/trending`).
- Story/cluster grouping metadata (`clusterId`, `relatedCount`) without sentiment analysis.

### Module 6 — Personalized Recommendation System (Unfinished Core Logic)
- Personalized feed ranking endpoint (`GET /api/recommendations`) combining `preferredCategories`, `preferredTopics`, reading history vector centroid, and freshness decay.
- Similar-article recommendations leveraging `reading_history` and ChromaDB vectors.
- Sensible cold-start fallback (category/trending defaults when history is empty).
- Frontend **"For You"** feed tab/section integrated cleanly alongside Discover.

### Module 7 — In-App Notification System (0% — push/email alerts excluded)
- MongoDB `notifications` collection (`{ userId, type, title, message, articleId, category, read, createdAt }`) with user-scoped compound indexes.
- Event/category-based in-app alert generation for matching user topics/categories or trending stories.
- Authenticated endpoints: `GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`.
- Header Notification Bell with unread badge, dropdown/drawer history, and read/mark-all-read UX.

### Module 8 — Reading Analytics Dashboard (0%)
- Authenticated Express MongoDB aggregation endpoint (`GET /api/analytics`) strictly scoped to `req.user.id`: total articles read, daily/weekly activity counts, most-read categories breakdown, bookmark-to-read stats, and 7/30-day reading trends.
- Frontend Analytics view with accessible KPI cards and responsive charts.

### Module 10 — Production Readiness & Deployment Infrastructure
- HTTP security headers (`helmet`), configurable Express `trust proxy`, rate limiters on `/api/auth/refresh` & `/api/auth/google*`.
- Server-restart resilience for article resolution (`ArticleCache` fallback recovery from ChromaDB or MongoDB article snapshot collection).
- Multi-stage Dockerfiles (`frontend`, `backend-node`, `ai-service`), `docker-compose.yml` with persistent volumes (ChromaDB + HuggingFace cache).
- ESLint + Prettier (`frontend/`, `backend-node/`), GitHub Actions CI/CD workflow, Playwright browser E2E tests, and unified deployment documentation.

---

## 5. Technical and Security Findings

### Critical
*None identified that compromise active local auth isolation or expose secrets; live AI runtime is blocked locally only by unconfigured `.env` entries (classified High below).*

### High
1. **Unconfigured Local AI Environment & Unverified Live LLM/Embedding Execution**
   - *Evidence:* `backend-node/.env` returned `AI_SERVICE_URL: false` and `AI_INTERNAL_SECRET: false`; `ai-service/.env` does not exist (`Test-Path ai-service/.env -> False`). Live Gemini API (`google-genai`) and `SentenceTransformer` model weights (`all-MiniLM-L6-v2`, ~90MB first download) have not been executed outside mocks.
   - *Impact:* Starting the stack today produces HTTP `503` on `/api/ai/*` endpoints.
2. **Missing HTTP Security Headers (`helmet`) & Proxy IP Configuration (`trust proxy`)**
   - *Evidence:* `backend-node/src/app.ts` sets `app.disable("x-powered-by")` and CORS, but neither `helmet` nor `app.set("trust proxy", ...)` is configured in `backend-node/package.json` or `app.ts`.
   - *Impact:* Missing `X-Content-Type-Options`, `X-Frame-Options`, `HSTS`, `Referrer-Policy`, and CSP headers; behind any reverse proxy (Render, Nginx, Cloud Run, ALB), `express-rate-limit` in `rateLimit.middleware.ts` would bucket all internet users under the load balancer's single IP.
3. **Zero Containerization & CI/CD Pipeline**
   - *Evidence:* Checked workspace root and all three service folders: no `Dockerfile`, `docker-compose.yml`, or `.github/workflows/*` exist.
   - *Impact:* No reproducible deployment artifact, persistent ChromaDB/model volume definition, or automated PR verification gate exists.

### Medium
4. **Incomplete Dark Theme Coverage & Missing OS `"system"` Theme Listener**
   - *Evidence:* Pattern scan confirmed `dark:` classes are absent from `frontend/src/components/ArticleChatbot.tsx`, `ArticleSkeleton.tsx`, `ReadingModal.tsx`, and `SavedView.tsx`, and mostly absent from `ArticleCard.tsx` outside the summary box. `frontend/src/utils/theme.ts` reads `matchMedia` only imperatively without a `change` listener.
   - *Impact:* Selecting `theme: "dark"` leaves modals, article cards, and saved/history pages predominantly white/light-themed.
5. **Process-Volatile `ArticleCache` Breaks AI Actions on Unbookmarked Feed Cards After Restart**
   - *Evidence:* `backend-node/src/services/articleCache.service.ts` is an in-memory `Map` (max 1000). `backend-node/src/services/ai.service.ts` resolves articles via `resolveServerSideArticle` (`ArticleCache` + user's `bookmarks`/`reading_history` only).
   - *Impact:* If Express restarts while a user keeps a feed tab open, clicking Summarize or Ask This Article on an unbookmarked article returns `404` even if ChromaDB already indexed it.
6. **`O(N)` ChromaDB Metadata Scan on `/health`**
   - *Evidence:* `ai-service/app/services/vector_store.py` (`ChromaVectorRepository.stats()`) runs `collection.get(include=["metadatas"])` on every `GET /health` call and iterates over every chunk in Python to count unique `article_id`s.
   - *Impact:* High memory/CPU overhead as the Chroma corpus grows under frequent orchestrator/Docker health probes.
7. **In-Memory Rate Limiters & Missing Rate Limits on `/api/auth/refresh` and `/api/auth/google*`**
   - *Evidence:* `backend-node/src/routes/auth.routes.ts` applies limiters to `signup`, `verify-email`, `resend-otp`, and `login`, leaving `/refresh`, `/google`, and `/google/callback` unlimited; `rateLimit.middleware.ts` and `aiRateLimit.middleware.ts` use single-node MemoryStore.
8. **Health Contract Mismatch Between Express & Frontend Header**
   - *Evidence:* `backend-node/src/controllers/health.controller.ts` omits `newsProvider` and `aiService`, while `frontend/src/components/Header.tsx` (lines 60–63, 134–138) checks `health?.newsProvider`. `newsApi.getAiHealth()` in `frontend/src/api/client.ts` is unreferenced in UI.
9. **Frontend Missing ESLint/Prettier & Real-Browser E2E Coverage**
   - *Evidence:* `frontend/package.json` contains only `typecheck`, `build`, and `test` (Vitest/jsdom with mocked `fetch`); neither Playwright/Cypress nor ESLint/Prettier is configured.

### Low
10. **Lazy Index Creation & Unbounded Graceful Shutdown Timeout (`backend-node/src/server.ts`):** `connectDatabase()` connects without upfront `ensureAuthIndexes()` / `ensureUserDataIndexes()`, and `shutdown()` relies on keep-alive sockets closing naturally with no force-exit timeout.
11. **No Live `SentenceTransformer` Integration Test Mark:** Python tests inject `DeterministicTestEmbeddings` to stay fast and offline; adding a dedicated opt-in smoke marker would validate real tensor shapes cleanly on model upgrades.
12. **Uncommitted Git Working Tree:** All new Stage 1–Module 4 work (`backend-node/`, `ai-service/`, modified `frontend/`) is currently uncommitted in local Git status.

---

## 6. Verification Report

All checks below were executed directly during this audit on `2026-12-16` without modifying any source code or `.env` files.

### Automated Suites (Mocked External Providers / Test Doubles)
| Layer | Command | Result | Scope & Conditions |
|---|---|---|---|
| **Frontend** | `cd frontend; npm run typecheck; npm run build; npm test` | **Passed** (`0` exit): `tsc --noEmit` ok, Vite build (`dist/`) ok (`656ms`), **3/3 files, 14/14 Vitest tests passed** | Uses jsdom + mocked `globalThis.fetch` (`authClient.test.ts` 4, `aiFlows.test.tsx` 2, `authFlows.test.tsx` 8). |
| **Express Backend** | `cd backend-node; npm run typecheck; npm run build; npm test -- --runInBand` | **Passed** (`0` exit): `tsc --noEmit` ok, `tsc -p tsconfig.json` ok, **26/26 Jest suites, 155/155 tests passed** (`41.3s`) | Mocked MongoDB (`Db`/sessions), HTTP (`fetch`), Google OAuth, Brevo, and Python AI service. |
| **Python AI Service** | `cd ai-service; .venv\Scripts\python.exe -c "import fastapi, google.genai, sentence_transformers, chromadb, pydantic, bs4, httpx; print('PYTHON_IMPORTS_OK')"` | **Passed**: `PYTHON_IMPORTS_OK` | Verified all Python packages import cleanly in Python 3.13 `.venv`. |
| **Python Static Typecheck** | `cd ai-service; .venv\Scripts\python.exe -m mypy app tests` | **Passed**: `Success: no issues found in 26 source files` | Strict checks across all `app/` and `tests/` modules. |
| **Python Test Suite** | `cd ai-service; .venv\Scripts\python.exe -m pytest -v` | **Passed**: **13/13 Pytest tests passed** (`1.85s`) | Uses `FakeGeminiService`, `DeterministicTestEmbeddings`, `EphemeralClient`, and temp `PersistentClient`. |

### Live Integration Checks Executed (Read-Only / Non-Destructive)
| Check | Observed Output | Status |
|---|---|---|
| **FastAPI Live Server `/health`** (`uvicorn app.main:app` on port `18126`, temp Chroma dir) | HTTP `200`, `status: "ok"`, `chromaReady: true`, `internalSecretConfigured: true`, `geminiConfigured: false` | **LIVE VERIFIED** |
| **Compiled Express `/api/health` + MongoDB Atlas Ping** | HTTP `200`, `database: { status: "connected", database: "news_aggregator" }` | **LIVE VERIFIED** |
| **Compiled Express Live Feed (`GET /api/news?category=Tech&page=1&limit=2`)** | HTTP `200`, `provider: "combined"`, `gnews: ok (4)`, `newsapi: ok (4)`, `articleCount: 2` | **LIVE VERIFIED** |
| **Express `aiClient.getHealth()` → Live FastAPI `/health`** | Returned `status: "ok"`, `service: "pulsewire-ai-service"`, `chromaReady: true` | **LIVE VERIFIED** |

### Explicitly NOT VERIFIED Against Live External Services
- **Live Gemini API generation** (`ask-article`, `discover`, `summarize` with real `GEMINI_API_KEY`).
- **Live Sentence Transformers model execution** (`all-MiniLM-L6-v2` download + vector dimension verification).
- **Live Express → Python RAG/Summarization E2E flow** with populated `backend-node/.env` and `ai-service/.env`.
- **Live Brevo transactional OTP email delivery** and **live browser Google OAuth sign-in**.
- **Real-browser Playwright/Cypress E2E tests** and **Docker multi-container deployment**.

---

## 7. Completion Scorecard

**Calculation Method:** Each module is decomposed into concrete atomic capabilities (`84` total across Modules 1–10). Capabilities that are implemented end-to-end with passing automated checks receive **`1.0`** (`Verified Complete`). Capabilities that are implemented in code and tested with mocks, or have documented partial UI/contract/environment gaps, receive **`0.5`** (`Partial`). Unstarted capabilities receive **`0.0`** (`Missing`). Module `% = (Complete + 0.5 * Partial) / Total * 100`.

| Module | Planned Scope (Items) | Verified Complete | Partial | Missing | Status |
|---|---:|---:|---:|---:|---|
| **Module 1 — Live News Engine** | 10 | 10 | 0 | 0 | **100.0%** (Complete) |
| **Module 2 — Auth & User Management** | 12 | 10 | 2 | 0 | **91.7%** (Live OAuth/Brevo unverified) |
| **Module 3 — Bookmarks & Reading History** | 7 | 7 | 0 | 0 | **100.0%** (Complete) |
| **Module 4 — AI + RAG Intelligence Engine** | 15 | 12 | 3 | 0 | **90.0%** (Live Gemini/HF/env unverified) |
| **Module 5 — News Intelligence** | 5 | 0 | 0 | 5 | **0.0%** (Not started) |
| **Module 6 — Personalized Recommendations** | 5 | 0 | 1 | 4 | **10.0%** (Prefs UI/DB only) |
| **Module 7 — In-App Notification System** | 6 | 0 | 0 | 6 | **0.0%** (Not started) |
| **Module 8 — Reading Analytics Dashboard** | 6 | 0 | 0 | 6 | **0.0%** (Not started) |
| **Module 9 — UI/UX Completion** | 7 | 3 | 4 | 0 | **71.4%** (Dark mode & a11y gaps) |
| **Module 10 — Production Readiness & Deployment** | 11 | 0 | 4 | 7 | **18.2%** (Unit suites only; no Docker/CI) |
| **TOTAL (PulseWire 2.0 Scope)** | **84** | **42** | **14** | **28** | **58.3% Complete (41.7% Remaining)** |

---

## 8. Remaining Development Phases

### Phase 1 — P0 Live Verification, Core Security Hardening & AI Runtime Reliability
- **Objective:** Eliminate `P0` runtime blockers, validate real AI/Auth external integrations end-to-end, and harden Express & Chroma before building Modules 5–8 on top.
- **Features Included:** Local `.env` AI wiring & live verification (Gemini + SentenceTransformer + Brevo + Google OAuth), `helmet` + `trust proxy` + OAuth/refresh rate limiters, Chroma `O(1)` health stats cache, server-restart article resolution resilience, startup index bootstrap, and health contract alignment.
- **Frontend Scope:** Update `Header.tsx` health status mapping cleanly or consume `/api/ai/health` status safely without breaking public views.
- **Express Backend Scope:** Install/wire `helmet`, configure `trust proxy`, add rate limits to `/api/auth/refresh` & `/api/auth/google*`, bootstrap `ensureAuthIndexes` & `ensureUserDataIndexes` on startup connect, add shutdown timeout, enrich `/api/health` safely with non-secret `newsProvider` & optional `aiService` readiness, and add fallback lookup from ChromaDB/article metadata snapshot when `ArticleCache` misses after restart.
- **Python AI Service Scope:** Configure `ai-service/.env`, maintain an `O(1)` cached/tracked count of indexed unique articles in `ChromaVectorRepository.stats()`, expose internal metadata lookup endpoint (`GET /internal/articles/{id}`) if Express fallback needs persisted metadata, and run a controlled live Gemini + `all-MiniLM-L6-v2` verification test.
- **Database Changes:** None destructive (optional read-only/internal index check on startup).
- **Dependencies:** Modules 1–4.
- **Integration Requirements:** Both `backend-node` and `ai-service` running with matching `AI_INTERNAL_SECRET`, valid `GEMINI_API_KEY`, and MongoDB Atlas connectivity.
- **Testing & Acceptance Criteria:** All Jest/Pytest/Vitest tests pass; live `/api/ai/{health,summarize,ask-article,discover}` verified against real Gemini & SentenceTransformer; security headers & proxy rate limits tested via Supertest.
- **Estimated Effort:** **2–3 focused days**.
- **Definition of Done:** Live stack runs cleanly locally with zero `503` AI config errors, real embeddings + Gemini verified, and all `P0` security/reliability items resolved.

---

### Phase 2 — Modules 5 & 6: News Intelligence & Personalized Recommendation Engine (`P1`)
- **Objective:** Leverage ChromaDB vector embeddings and user preferences/reading history to provide cross-provider story intelligence and personalized feeds (excluding sentiment analysis).
- **Features Included:** Cross-provider near-duplicate & related-story detection, topic clustering/trending topics extraction, and hybrid personalized "For You" recommendations combining `preferredCategories`, `preferredTopics`, reading history centroids, and cold-start fallbacks.
- **Frontend Scope:** Add **"For You"** personalized section/tab in Discover view, **"Trending Topics"** chips/bar, and a **"Related Coverage"** panel inside `ReadingModal.tsx` (with loading, empty, and error states).
- **Express Backend Scope:** Add JWT-protected `GET /api/recommendations` (and optional public `GET /api/intelligence/trending` + `GET /api/news/:id/related`), fetch user's preferences & recent `reading_history` from MongoDB (`req.user.id`), call internal `ai-service` intelligence endpoints cleanly, and enforce validation/caching.
- **Python AI Service Scope:** Add `/internal/intelligence/related`, `/internal/intelligence/trending`, and `/internal/intelligence/recommend` using existing ChromaDB embeddings (cosine similarity clustering for cross-provider near-duplicates + multi-vector user profile similarity + recency decay). **Explicitly exclude sentiment analysis.**
- **Database Changes:** None required beyond existing `users` preferences and `reading_history` (optional read-only aggregation queries).
- **Dependencies:** Phase 1 (verified embeddings + persistent ChromaDB).
- **Integration Requirements:** Feed ingestion continuously keeps ChromaDB populated so clustering, trending, and similarity search return fresh articles.
- **Testing & Acceptance Criteria:** Python tests for near-duplicate clustering, exclusion of source article from related results, trending keyword extraction, and personalized ranking vs cold-start fallback; Express Supertest + auth isolation tests; Vitest UI tests for Related Coverage and For You feed.
- **Estimated Effort:** **4–5 focused days**.
- **Definition of Done:** Users see personalized feeds reflecting their preferences/history (with clean new-user fallback), trending topics, and related cross-provider coverage inside Reading Mode.

---

### Phase 3 — Modules 7 & 8: In-App Notification System & Reading Analytics Dashboard (`P1`)
- **Objective:** Deliver user-scoped persistent in-app alerts and interactive reading analytics built cleanly on Express + MongoDB Atlas.
- **Features Included:** Notification bell with unread badge, notification drawer/history, category/trending alerts (in-app only — no push/email alerts), mark-one & mark-all read; Analytics dashboard with total articles read, daily/weekly activity chart, most-read categories, bookmark count/rate, and trends.
- **Frontend Scope:** Add Notification Bell + dropdown/panel in `Header.tsx` (authenticated only), unread counter polling/refresh, and a dedicated **Analytics** navigation view (`AnalyticsView.tsx`) with accessible SVG/chart visualizations, loading/empty/error states.
- **Express Backend Scope:** Add `notification.model.ts`, `notification.repository.ts`, `notification.service.ts`, `notifications.routes.ts` (`GET /api/notifications`, `PATCH /api/notifications/:id/read`, `PATCH /api/notifications/read-all`, `DELETE /api/notifications/:id`), alert generation on matching user category/topic preferences during news/trending updates (preventing duplicates), and `analytics.routes.ts` (`GET /api/analytics`) executing user-scoped MongoDB aggregations over `reading_history` and `bookmarks`.
- **Python AI Service Scope:** None required (optional consumption of Phase 2 trending topics for generating in-app alerts).
- **Database Changes:** New `notifications` collection in MongoDB with indexes `idx_user_notifications_recent` (`{ userId: 1, createdAt: -1 }`), `idx_user_notifications_unread` (`{ userId: 1, read: 1, createdAt: -1 }`), and deduplication key `{ userId: 1, articleId: 1, type: 1 }` (`unique: true` partial/compound) + TTL cleanup index (`30–90` days) matching legacy `authIndexes`/`userDataIndexes` conventions. Ensure `demo-user-01` remains untouched.
- **Dependencies:** Module 2/3 (`users`, `bookmarks`, `reading_history`) + Phase 2 (for trending/topic alert enrichment).
- **Integration Requirements:** Every notification and analytics query must strictly filter by `req.user.id`; opening an article updates `reading_history` and triggers analytics refresh.
- **Testing & Acceptance Criteria:** Express Jest tests for MongoDB notification index creation, multi-user isolation (User A cannot mark/read User B's alerts), idempotent mark-all-read, analytics aggregation math accuracy (empty vs populated user history); Vitest tests for Notification Bell badge updates, read toggles, and Analytics charts/empty states.
- **Estimated Effort:** **4–5 focused days**.
- **Definition of Done:** Authenticated users receive category-relevant in-app alerts, can manage read status cleanly, and can inspect real per-user reading analytics backed by MongoDB.

---

### Phase 4 — Module 9: UI/UX, Dark Theme & Accessibility Completion (`P1`)
- **Objective:** Bring every existing and newly added screen up to consistent responsive, dark/light/system theme, and WCAG AA accessibility standards without redesigning working flows.
- **Features Included:** Full `dark:` theme parity across `ReadingModal.tsx`, `ArticleChatbot.tsx`, `SavedView.tsx`, `ArticleSkeleton.tsx`, `ArticleCard.tsx`, and any new views; reactive OS `prefers-color-scheme` listener in `utils/theme.ts`; mobile navigation refinement for Discover/For You/Bookmarks/History/Analytics/Notifications/Profile; modal focus trap & restore; keyboard/ARIA improvements.
- **Frontend Scope:** Audit and update Tailwind `dark:` variants across all components; enhance `ReadingModal` focus management and ARIA landmarks; optimize compact mobile `<nav>` responsiveness.
- **Express Backend & Python AI Service Scope:** None.
- **Database Changes:** None.
- **Dependencies:** Phases 2 & 3 (all UI surfaces exist before final cross-app polish).
- **Testing & Acceptance Criteria:** Vitest tests verifying Dark/System live media-query switching, `ReadingModal` focus-trap & Escape behavior, and zero regressions across Auth, Bookmarks, AI, Notifications, and Analytics UI tests.
- **Estimated Effort:** **2–3 focused days**.
- **Definition of Done:** Light, Dark, and System themes render crisply across 100% of views; mobile, tablet, and desktop breakpoints show zero overflow/overlap; keyboard navigation works end-to-end.

---

### Phase 5 — Module 10: Production Readiness, E2E Suite, Docker & CI/CD (`P2`)
- **Objective:** Containerize all three services, automate quality checks & tests via GitHub Actions, verify real-browser E2E journeys, and publish complete production deployment documentation.
- **Features Included:** Multi-stage Dockerfiles, local & production `docker-compose.yml` (with persistent ChromaDB + HuggingFace model cache volumes), GitHub Actions CI/CD, ESLint + Prettier formatting checks, Playwright real-browser E2E test suite, Redis/rate-limit scaling guidance & production deployment checklist.
- **Frontend Scope:** Production static Nginx/CDN Dockerfile + SPA rewrite + `/api` reverse proxy config; ESLint & Prettier config; Playwright specs.
- **Express Backend Scope:** Production multi-stage Node 22 Dockerfile (`dist/` build), healthcheck script, ESLint & Prettier config.
- **Python AI Service Scope:** Production Python 3.13 Dockerfile with non-root user, persistent `/data/chroma` and `/data/hf_cache` volume mount strategy, healthcheck.
- **Database & Vector Store Strategy:** Document Atlas network/index bootstrap runbook and persistent block storage for ChromaDB (`single writer` volume lock considerations).
- **Dependencies:** Phases 1–4.
- **Testing & Acceptance Criteria:** `docker compose up --build` starts healthy `frontend`, `backend-node`, and `ai-service` containers; GitHub Actions CI workflow passes lint, typecheck, build, Jest, Pytest, Mypy, Vitest, and Playwright E2E against mocked/local services.
- **Estimated Effort:** **3–4 focused days**.
- **Definition of Done:** Full containerized stack builds and passes automated CI/CD + E2E verification, with complete deployment & operations docs.

---

## 9. Recommended Execution Order

1. **Phase 1 First (`P0` Live Verification & Security Hardening):** Unblocks real AI/RAG runtime locally, confirms Gemini + `all-MiniLM-L6-v2` + Brevo + OAuth work against live services, fixes `helmet`/`trust proxy`/`stats()`/`ArticleCache` gaps before stacking complex features on top.
2. **Phase 2 Second (Modules 5 & 6 — Intelligence & Recommendations):** Builds directly onto Phase 1's verified ChromaDB embeddings and enriches user engagement/feed discovery while providing trending signals usable by notifications.
3. **Phase 3 Third (Modules 7 & 8 — Notifications & Reading Analytics):** Consumes user `reading_history`, `bookmarks`, preferences, and Phase 2 category/trending signals cleanly in one cohesive MongoDB + Express + React pass.
4. **Phase 4 Fourth (Module 9 — UI/UX & Theme Completion):** Ensures Dark/Light/System theming, responsive mobile nav, and keyboard accessibility are finalized once across *all* finished screens (`Discover`, `For You`, `ReadingModal`, `SavedView`, `Notifications`, `Analytics`, `Profile`).
5. **Phase 5 Last (Module 10 — Production Readiness, Docker & CI/CD):** Packages the finalized multi-service codebase cleanly into Docker, runs full Playwright E2E across all features, and establishes CI/CD & deployment automation.

---

## 10. Time Estimate

- **Estimated Remaining Focused Working Days:** **15 – 20 focused days**
  - Phase 1: `2 – 3` days
  - Phase 2 (Modules 5 & 6): `4 – 5` days
  - Phase 3 (Modules 7 & 8): `4 – 5` days
  - Phase 4 (Module 9): `2 – 3` days
  - Phase 5 (Module 10): `3 – 4` days
- **Optimistic Scenario:** **12 – 14 focused days** (if live Gemini/Brevo/OAuth credentials already pass without quota/OAuth redirect friction and UI/chart components integrate quickly).
- **Realistic Scenario:** **16 – 20 focused days** (accounting for real-model tuning of similarity thresholds in Module 5/6, MongoDB notification deduplication edge cases, full dark-mode cleanup, and Docker image size/model-caching optimization in `ai-service/`).
- **Potential Timeline Blockers:**
  - Gemini free-tier rate limits / quota exhaustion during live testing.
  - First-run `sentence-transformers` + `torch` container image size (`~2–3GB` CPU image) and cold-start latency during Docker packaging.
  - Brevo sender domain verification / Google Cloud OAuth authorized redirect domain updates for staging URLs.
  - Multi-worker ChromaDB file-lock contention if `uvicorn` were scaled >1 worker with embedded local `PersistentClient` (must keep 1 worker per Chroma persistent volume or run Chroma server mode).

---

## 11. Final Definition of PulseWire 2.0 Completion

PulseWire 2.0 can be declared **complete and production-ready** only when ALL of the following hold true:

1. **All 10 Approved Modules Implemented End-to-End:** News Aggregation, Auth/OAuth/Profile, Bookmarks & History, AI + RAG (`Ask`, `Discover`, `Summarize`), News Intelligence (dedup, related, trending — no sentiment analysis), Personalized Recommendations (`For You` + cold-start fallback), In-App Notifications (bell + history + read states — no push/email alerts), Reading Analytics Dashboard, Full Dark/Light/System Responsive Accessible UI, and Containerized Deployment + CI/CD.
2. **Real Integration Verification Completed:** Live Gemini API calls, real Sentence Transformers embedding generation & ChromaDB persistence, live MongoDB Atlas CRUD/aggregations across all collections (preserving legacy `demo-user-01` isolation), and live Brevo + Google OAuth flows all verified cleanly.
3. **Security & Reliability Controls Enforced:** Zero exposed secrets; `helmet`, CORS, `trust proxy`, SSRF guards, prompt-injection delimiters, Zod/Pydantic strict validation, and per-user/IP rate limits verified active; graceful outage degradation verified between `Express ↔ Python`.
4. **Full Quality Gate Passing:** Frontend (`tsc`, `vite build`, ESLint, Vitest), Express (`tsc`, build, ESLint, Jest), Python AI (`mypy`, `pytest`), real-browser Playwright E2E, and `docker compose` smoke tests pass in CI (`0` failures), with legacy `backend/` remaining completely untouched and safe for retirement/archival.
