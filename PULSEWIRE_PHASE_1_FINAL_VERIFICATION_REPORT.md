# PulseWire 2.0 — Phase 1 Final Verification Report

**Overall Phase 1 Status:** `PARTIAL`

Per the Task 6 acceptance criteria, Phase 1 cannot be marked fully complete because live Brevo inbox OTP delivery and interactive Google OAuth browser consent could not complete end-to-end against external providers/browser automation. Live **Gemini (`gemini-3.5-flash-lite`)** generation, a **30-question live RAG evaluation (`30/30`: `20/20` answered with citations, `10/10` refused/injection-guarded)**, real `sentence-transformers/all-MiniLM-L6-v2` embeddings, ChromaDB persistence, live `Express -> Python FastAPI -> ChromaDB -> Gemini` integration, and all automated regression suites passed.

---

## 1. Executive Summary

| Verification Area | Status | Notes |
| --- | --- | --- |
| Live Gemini AI generation (`/api/ai/summarize`, `/api/ai/ask-article`, `/api/ai/discover`) | `PASS` | `GEMINI_API_KEY` configured in `ai-service/.env`; upgraded deprecated `gemini-2.5-flash` (`404` for new keys) to `gemini-3.5-flash-lite`. Verified live Express -> FastAPI -> ChromaDB -> Gemini `200 OK` (`mode: "gemini"`, `isFallback: false`, grounded citations, and insufficient-evidence handling) plus a **30-question live eval (`20/20` answerable, `10/10` refusal/injection)** (`954.5 ms` median latency). |
| Live Brevo configuration & API reachability | `PASS` | `BREVO_API_KEY` and sender email/name are configured (`CHECK_BREVO_API_KEY_CONFIGURED=true`, `CHECK_BREVO_SENDER_CONFIGURED=true`), and `BREVO_API_KEY` reaches `https://api.brevo.com/v3/*` as a scoped transactional key (`403 permission_denied` on `/v3/account` and `/v3/senders`, not `401`). |
| Live Brevo OTP email inbox receipt & verification | `NOT VERIFIED` | Scoped key lacks read access to `/v3/senders` verification status, and live inbox OTP receipt/submission was not executed in a live user mailbox. |
| Google OAuth HTTP initiation (`/api/auth/google`) | `PASS` | Config present (`GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google/callback`, `FRONTEND_URL=http://localhost:5173`). Live Express returned `302` to `https://accounts.google.com/o/oauth2/v2/auth` with PKCE `S256`, `state`, `nonce`, and `HttpOnly` OAuth transaction cookie. |
| Google OAuth interactive browser consent & callback | `BLOCKED` / `NOT VERIFIED` | Browser subagent failed to attach to Chrome (`Could not connect to Chrome... DevToolsActivePort (ENOENT)`). Interactive consent, callback redirect, refresh-token handoff, profile load, and logout remain `NOT VERIFIED` in a live browser. |
| Live `Frontend -> Express -> Python FastAPI` integration | `PASS` | Verified live via Vite `/api` proxy (`http://localhost:5173`) -> Express (`http://localhost:5000`) -> FastAPI (`http://127.0.0.1:8000`) + MongoDB Atlas (`news_aggregator`) + ChromaDB (`./data/chroma`). |
| Real embedding model & ChromaDB persistence | `PASS` | `sentence-transformers/all-MiniLM-L6-v2` produced 384-dim unit-norm vectors (`EMBEDDING_DIM=384`, `EMBEDDING_NORM=1.000000`), persisted across restart (`STATS_AFTER_RESTART=(True, 2, 2)`, `REBUILD_SCANS=0`), and maintained strict article isolation. |
| Automated regression suites (Frontend, Express, Python) | `PASS` | Total across all three services after code edits: **192 passed, 0 failed, 0 skipped** (Frontend Vitest `15/15`, Express Jest `162/162`, Python Pytest `15/15`), plus clean `tsc --noEmit`, `vite build`, Express build, and `mypy` (`26` files). |

---

## 2. Gemini Live Verification Results

- **Configuration Check:** `AI_GEMINI_CONFIGURED=true`, `AI_GEMINI_MODEL=gemini-3.5-flash-lite` (upgraded from `gemini-2.5-flash`, which returned `404 NOT_FOUND` for new API keys).
- **Live Gemini Generation (Express `aiClient` -> FastAPI -> ChromaDB -> Gemini):** `PASS`
  - `POST /api/ai/summarize`: HTTP `200`, `mode: "gemini"`, `isFallback: false`, `bullets: 3`.
  - `POST /api/ai/ask-article` (relevant query): HTTP `200`, `mode: "gemini-direct"`, `retrievalMode: "direct-context"`, `insufficientEvidence: false`, `citations: 1`, `groundingOverlapRatio: 0.7778`.
  - `POST /api/ai/discover` (grounded query): HTTP `200`, `mode: "gemini-rag"`, `insufficientEvidence: false`, `citations: 1`, `maxSimilarity: 0.4831`, `groundingOverlapRatio: 0.4531`.
  - `POST /api/ai/discover` (out-of-corpus query): HTTP `200`, `mode: "gemini-rag-insufficient"`, `insufficientEvidence: true`, `citations: 0`.
- **Live 30-Question RAG Evaluation (`ai-service/eval/rag_eval.py`):** `PASS` (`30/30`)
  - **20/20 answerable queries** (10 single-article Ask-Article + 10 multi-article Discover) answered accurately with grounded citations and `insufficientEvidence: false`.
  - **10/10 refusal & adversarial queries** (4 unanswerable Ask-Article, 1 thin-article stub, 3 out-of-corpus Discover blocked at cosine cutoff `< 0.25`, and 2 delimiter prompt-injection attacks) refused/neutralized cleanly with `promptInjectionDetected: true` and zero leaked secrets.
  - **Observed Latency (`gemini-3.5-flash-lite` + `all-MiniLM-L6-v2`):** Median **`954.5 ms`**, P95 **`4379.0 ms`**.
- **Automated Unit/Mocked Coverage:** Verified in Python Pytest (`15 passed`) and Express Jest (`162 passed`).

---

## 3. Brevo OTP Live Verification Results

- **Configuration & API Key Check:** `PASS`
  - `CHECK_BREVO_API_KEY_CONFIGURED=true` and `CHECK_BREVO_SENDER_CONFIGURED=true` in `backend-node/.env`.
- **Brevo REST API Reachability:** `PASS` (for API connectivity; `NOT VERIFIED` for sender verification read)
  - `GET https://api.brevo.com/v3/account` -> `STATUS=403 CODE=permission_denied MSG=api key is not authorized for resource "account"`
  - `GET https://api.brevo.com/v3/senders` -> `STATUS=403 CODE=permission_denied MSG=api key is not authorized for resource "account"`
  - Result indicates a scoped transactional key reaches Brevo (`403` scope restriction rather than `401` invalid key), while sender verification status cannot be queried via `/v3/senders`.
- **Live Signup OTP Email Delivery & Expiry/Attempt/Cooldown Flow:** `NOT VERIFIED` live against a real inbox.
  - Mocked Jest authentication/OTP suites (`backend-node`) verify OTP generation, invalid OTP rejection, expiry enforcement, 5-attempt lockout, and resend cooldown/rate limits without modifying security thresholds.

---

## 4. Google OAuth Browser Verification Results

- **Configuration Check:** `PASS`
  - `CHECK_GOOGLE_CLIENT_ID_CONFIGURED=true`
  - `CHECK_GOOGLE_CLIENT_SECRET_CONFIGURED=true`
  - `CHECK_GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google/callback`
  - `CHECK_FRONTEND_URL=http://localhost:5173`
- **Live Express OAuth Start (`GET http://localhost:5000/api/auth/google`):** `PASS`
  - `LIVE_GOOGLE_START_STATUS=302`
  - `LIVE_GOOGLE_HOST=https://accounts.google.com/o/oauth2/v2/auth`
  - `LIVE_GOOGLE_HAS_PKCE_S256=true`
  - `LIVE_GOOGLE_HAS_STATE=true`
  - `LIVE_GOOGLE_HAS_NONCE=true`
  - `LIVE_GOOGLE_CALLBACK_PARAM=http://localhost:5000/api/auth/google/callback`
  - `LIVE_OAUTH_COOKIE_HTTPONLY=true`
- **Browser Subagent Execution:** `BLOCKED`
  - Browser automation against `http://localhost:5173` returned: `Could not connect to Chrome. Cause: Could not find DevToolsActivePort for chrome at C:\Users\ABDULLAH\AppData\Local\Google\Chrome\User Data\DevToolsActivePort (ENOENT)`.
- **Full Interactive Consent / Callback / Session Handoff / Logout:** `NOT VERIFIED` in a real browser session.

---

## 5. Express-to-Python Integration Results

- **Status:** `PASS`
- **Defect Identified & Fixed During Live Health Verification:**
  - Live cold `GET /api/health` initially reported `aiService: {"status":"unavailable","configured":true,"reachable":false}` because cold lazy `import chromadb` inside `ai-service` took `1722.8ms`, exceeding Express's `1500ms` readiness probe timeout (subsequent warm probes measured `84ms`).
  - Updated `backend-node/src/controllers/health.controller.ts` line 92 (`probeTimeoutMs` default `1500` -> `3500`), rebuilt `backend-node`, and re-verified against live running daemons.
- **Live Stack Smoke Test (`Vite :5173 -> Express :5000 -> FastAPI :8000 -> ChromaDB ./data/chroma`):** `PASS`
  - `VITE_PROXY_HEALTH_STATUS=200`
  - `VITE_PROXY_HEALTH_BODY={"status":"ok","service":"pulsewire-express-backend","environment":"development","database":{"status":"connected","database":"news_aggregator"},"newsProvider":{"status":"configured","provider":"combined"},"aiService":{"status":"ok","configured":true,"reachable":true},"timestamp":"2026-12-15T19:07:30.462Z"}`
  - `VITE_PROXY_NEWS_STATUS=200, PROVIDER=combined, COUNT=2`
  - `PY_HEALTH_AFTER_LIVE_NEWS={"status":"ok","embeddingModel":"sentence-transformers/all-MiniLM-L6-v2","chromaReady":true,"indexedChunksCount":8,"indexedArticlesCount":8}`
  - `LIVE_PYTHON_RECOVERY_STATUS=200, ID_MATCH=true` (confirmed `/api/news/:id` resolution and resilience)
  - `UNAUTH_AI_HEALTH_STATUS=401` (confirmed internal `AI_INTERNAL_SECRET` enforcement on Python service)
  - All temporary test server processes were stopped cleanly after verification.

---

## 6. ChromaDB and Embedding Verification Results

- **Status:** `PASS`
- **Model Verified:** `sentence-transformers/all-MiniLM-L6-v2` (with `HF_HUB_DISABLE_XET=1`)
- **Observed Metrics:**
  - `EMBEDDING_DIM=384`
  - `EMBEDDING_NORM=1.000000`
  - `STATS_AFTER_RESTART=(True, 2, 2)` (`chromaReady=True`, 2 articles, 2 chunks retained after service restart)
  - `REBUILD_SCANS=0` (O(1) health statistics preserved without full metadata scan)
  - `RETRIEVED_HITS=1, TOP_ID=real-tech-001, TOP_SCORE=0.6938`
  - `ISOLATED_ARTICLE_IDS=['real-tech-001']` (article-level isolation verified)
- During the live Vite/Express/FastAPI `/api/news` smoke test, `./data/chroma` ingested 8 live articles / 8 chunks via `all-MiniLM-L6-v2`; existing ChromaDB data was preserved untouched.

---

## 7. Regression Test Results

All checks ran **after** the final edit to `backend-node/src/controllers/health.controller.ts` in their respective directories:

| Component | Command | Result | Details |
| --- | --- | --- | --- |
| Frontend (`frontend/`) | `npm run typecheck` | `PASS` | `tsc --noEmit` completed with 0 errors. |
| Frontend (`frontend/`) | `npm run build` | `PASS` | `vite build` succeeded in `1.14s`. |
| Frontend (`frontend/`) | `npm test` | `PASS` | Vitest: `Test Files 3 passed (3)`, `Tests 15 passed (15)` (`authClient.test.ts` 4, `aiFlows.test.tsx` 3, `authFlows.test.tsx` 8). |
| Express Backend (`backend-node/`) | `npm run typecheck` | `PASS` | `tsc --noEmit` completed with 0 errors. |
| Express Backend (`backend-node/`) | `npm run build` | `PASS` | `tsc -p tsconfig.json` completed with 0 errors. |
| Express Backend (`backend-node/`) | `npm test -- --runInBand` | `PASS` | Jest: `Test Suites: 27 passed, 27 total`, `Tests: 162 passed, 162 total`, `0` skipped (`38.184 s`). |
| Python AI Service (`ai-service/`) | `.venv\Scripts\python.exe -m pytest -v` | `PASS` | Pytest: `15 passed in 1.90s`. |
| Python AI Service (`ai-service/`) | `.venv\Scripts\python.exe -m mypy app tests` | `PASS` | `Success: no issues found in 26 source files`. |

**Combined Automated Suite Total:** `192 passed / 0 failed / 0 skipped`

---

## 8. Exact Blockers and Required User Actions

1. **Live Brevo OTP Inbox Verification (`NOT VERIFIED`):**
   - **Blocker:** Current `BREVO_API_KEY` is scope-restricted (`403 permission_denied` on `/v3/account` and `/v3/senders`), and no live user mailbox OTP test was run.
   - **Required User Action:** Ensure `BREVO_SENDER_EMAIL` is verified in the Brevo dashboard, then test `POST /api/auth/signup`, `POST /api/auth/verify-email` (valid, wrong, expired/cooldown), and `POST /api/auth/resend-otp` using a controlled email address you can read.
2. **Live Google OAuth Browser E2E Verification (`BLOCKED` / `NOT VERIFIED`):**
   - **Blocker:** Chrome DevTools debugging port was unavailable to the browser subagent (`DevToolsActivePort (ENOENT)`).
   - **Required User Action:** Launch `ai-service`, `backend-node`, and `frontend` (`http://localhost:5173`), open Chrome interactively (or launch Chrome with `--remote-debugging-port` for automation), click **Sign in with Google**, complete Google consent, verify redirect to `http://localhost:5173/auth/callback` with no tokens in the URL, confirm `POST /api/auth/refresh` + `GET /api/auth/me` succeed, visit a protected route, and verify logout clears the session.

---

## 9. Files Modified

- `backend-node/src/controllers/health.controller.ts` (line 92): Increased default `aiProbeTimeoutMs` from `1500` to `3500` ms so Express readiness checks tolerate cold `chromadb` lazy initialization (`1722.8ms` observed on cold start).
- `ai-service/app/config.py`, `ai-service/app/services/gemini_client.py`, `ai-service/.env.example`: Updated default Gemini model from deprecated `gemini-2.5-flash` to `gemini-3.5-flash-lite`.
- `ai-service/app/services/rag_service.py`, `ai-service/tests/test_ai_endpoints.py`: Expanded natural insufficient-evidence phrase detection (`there is no information`, `does not contain information`, `cannot be determined from the provided`) and added regression test.
- `ai-service/eval/rag_eval.py`, `ai-service/eval/rag_eval_results.json`: Added and ran a 30-question live RAG Guardrails & Reliability evaluation script.
- `PULSEWIRE_PHASE_1_FINAL_VERIFICATION_REPORT.md` (created & updated): Final Phase 1 verification report.

---

## 10. Boundary, Data & Secret Preservation Confirmation

- **Legacy `backend/` Directory:** Untouched (`git status --short --untracked-files=all backend/ backend-node/.env ai-service/.env` returned empty output).
- **Existing User Data & Vector Store:** No MongoDB `demo-user-01` records or existing database records were deleted or migrated; existing ChromaDB persistence under `ai-service/data/chroma` was preserved.
- **Secrets & Git State:** `.env` files (`backend-node/.env`, `ai-service/.env`) remain Git-ignored, no credential values were modified unnecessarily or printed in logs/reports, and no `git commit` or `git push` was executed.
