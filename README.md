# PulseWire 2.0 — AI-Powered News Intelligence & RAG Platform

PulseWire 2.0 is a three-tier, full-stack AI news aggregation and retrieval-augmented generation (RAG) platform built with **React 19, TypeScript, Node.js/Express, Python/FastAPI, MongoDB Atlas, ChromaDB, Sentence Transformers, and Google Gemini**.

It aggregates live headlines concurrently from multiple providers, secures user accounts with JWT refresh rotation, Brevo email OTP, and Google OAuth 2.0 (PKCE), isolates user bookmarks and reading history in MongoDB Atlas, and powers grounded AI article Q&A, multi-article news discovery, and summarization through an internal Python RAG microservice.

---

## Architecture

```text
React Frontend (Vite + TypeScript, :5173)
        │  REST JSON + Bearer Access Token (in-memory) + HttpOnly Refresh Cookie
        ▼
Express Backend (Node.js + TypeScript, :5000) ──────────► MongoDB Atlas (news_aggregator)
   │  JWT Auth, OAuth/OTP, Rate Limits, News Sync,          users, refresh_tokens,
   │  Bookmarks, History, Input Validation                  email_verification_otps,
   │                                                        bookmarks, reading_history
   │  Internal HTTP + X-Internal-Secret header
   ▼
Python AI Service (FastAPI, :8000)
   ├── Sentence Transformers (all-MiniLM-L6-v2, 384-dim embeddings)
   ├── ChromaDB (./data/chroma persistent vector store)
   └── Google Gemini 3.5 Flash Lite (google-genai SDK) + extractive fallback
```

### Core Architectural Boundaries
- **Frontend (`frontend/`)** communicates exclusively with the Express API (`backend-node/`), stores access tokens strictly in memory, and sends `HttpOnly` refresh cookies via `credentials: "include"`.
- **Express Backend (`backend-node/`)** owns authentication, authorization (`req.user.id`), rate limiting, external news provider integration, MongoDB persistence, and calls the internal AI service.
- **Python AI Service (`ai-service/`)** is an internal-only service protected by `X-Internal-Secret`, responsible for HTML normalization, overlapping text chunking, vector embeddings, ChromaDB indexing/retrieval, prompt-injection fencing, and Gemini generation.

---

## Implementation Status & Roadmap

### Implemented (Modules 1–4 + Phase 1 Hardening)

- **Multi-Source Live News Engine (`Module 1`)**
  - Concurrently fetches headlines across **Tech**, **Finance**, **Global**, and **Sports** from **GNews API v4** and **NewsAPI v2**.
  - Normalizes and deduplicates articles using deterministic `sha256(url.trim().toLowerCase())[:16]` IDs, sorts newest-first, caches combined feeds for 60s, and protects upstream quotas with mutex-serialized `1150ms` GNews spacing and `429` cooldowns.
  - Supports infinite scroll pagination and server-restart article recovery backed by ChromaDB metadata.
- **Authentication, OAuth & User Preferences (`Module 2`)**
  - **Local Auth & Email OTP:** `bcryptjs` (cost 12) password hashing, Brevo Transactional Email 6-digit OTP verification (`HMAC-SHA256`, 5-minute expiry, 5-attempt lockout, 60s resend cooldown, 5/hour cap) with atomic send reservation and rollback on delivery failure.
  - **JWT Refresh Rotation:** Short-lived access JWTs (`15m`) paired with SHA-256 hashed `HttpOnly` refresh tokens (`Path=/api/auth`) featuring transactional rotation and family-wide revocation on reuse detection.
  - **Google OAuth 2.0 / OIDC:** Authorization Code flow with PKCE (`S256`), cryptographic `state` and `nonce`, signed 5-minute `HttpOnly` transaction cookie, and safe account resolution (existing Google, verified local account linking, unverified local collision conversion, and new account creation).
  - **Profile & Preferences:** Editable display name, avatar URL, preferred categories, default category, custom topics, theme (`light`/`dark`/`system`), and summary length (`short`/`medium`/`detailed`).
- **User-Isolated Bookmarks & Reading History (`Module 3`)**
  - JWT-protected bookmark and reading history persistence scoped strictly to the authenticated user (`req.user.id`) with duplicate-safe MongoDB indexes.
- **AI + RAG Intelligence Engine (`Module 4`)**
  - **Ingestion & Indexing:** Cleans HTML with BeautifulSoup, splits into `900`-character overlapping chunks (`150`-char overlap) with deterministic `{article_id}::chunk::{index:04d}` IDs, generates `384`-dim unit-normalized `sentence-transformers/all-MiniLM-L6-v2` embeddings, and persists vectors in ChromaDB.
  - **Ask the Article:** Uses direct context for concise articles and `article_id`-isolated vector retrieval for long articles, returning citations or explicit insufficient-evidence responses.
  - **Discover News:** Multi-article RAG search with category filtering, relevance thresholding (`>= 0.25`), diversity caps, prompt-injection delimiter fencing, and source citations.
  - **Gemini Summarization:** Generates `short`, `medium`, or `detailed` summaries via **Gemini 3.5 Flash Lite** (`google-genai`) with automatic deterministic extractive fallback if Gemini is unavailable.
- **Security & Reliability Hardening (`Phase 1`)**
  - `helmet` security headers (strict API CSP, `no-referrer`, production HSTS), configurable `TRUST_PROXY`, dedicated auth/AI rate limiters (`express-rate-limit` with pluggable store factory), startup MongoDB index verification, `O(1)` sidecar ChromaDB health stats, SSRF URL blocking, and bounded graceful shutdown.

### Planned Roadmap (Upcoming Phases 2–5 — Not Yet Implemented)

- **Phase 2 — News Intelligence & Personalized Recommendations (`Modules 5 & 6`)**
  - Cross-provider semantic near-duplicate clustering using ChromaDB embeddings (without sentiment analysis).
  - **Related Coverage** panel inside Reading Mode (`GET /api/news/:id/related`) and **Trending Topics** detection (`GET /api/intelligence/trending`).
  - Hybrid **"For You"** personalized feed ranking (`GET /api/recommendations`) combining `preferredCategories`, `preferredTopics`, reading-history vector centroids, recency decay, and cold-start fallbacks.
- **Phase 3 — In-App Notifications & Reading Analytics (`Modules 7 & 8`)**
  - Persistent MongoDB `notifications` collection (`GET/PATCH/DELETE /api/notifications*`) with user-scoped deduplication and TTL indexes, surfaced via a Header Notification Bell and unread badge (in-app alerts only).
  - **Reading Analytics Dashboard** (`GET /api/analytics` + `AnalyticsView`) displaying total articles read, daily/weekly reading trends, top categories, and bookmark-to-read metrics.
- **Phase 4 — UI/UX, Dark Theme & Accessibility Completion (`Module 9`)**
  - Full `dark:` theme parity across modals, cards, skeletons, and saved/history views, live OS `prefers-color-scheme` system listener, modal focus trapping, and responsive mobile navigation polish.
- **Phase 5 — Docker, CI/CD & Production Deployment (`Module 10`)**
  - Multi-stage `Dockerfile`s (`frontend/`, `backend-node/`, `ai-service/`) and `docker-compose.yml` with persistent volumes for ChromaDB (`single-worker` volume lock) and HuggingFace model weights.
  - ESLint + Prettier formatting enforcement, GitHub Actions CI/CD pipeline, Playwright real-browser E2E test suite, optional Redis store integration for multi-instance rate limiting, and cloud deployment.

---

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Vitest + React Testing Library
- **Backend API:** Node.js, TypeScript, Express 4, MongoDB Driver 7 (`MongoDB Atlas`), Zod 4, `jsonwebtoken`, `bcryptjs`, `google-auth-library`, `helmet`, `express-rate-limit`, Jest + Supertest
- **AI / RAG Service:** Python 3.11–3.13, FastAPI, Uvicorn, Pydantic v2, `google-genai` (**Gemini 3.5 Flash Lite**), `sentence-transformers` (`all-MiniLM-L6-v2`), `chromadb`, BeautifulSoup4, Pytest + Mypy
- **External Services:** MongoDB Atlas, Google Gemini API, Brevo Transactional Email API, Google OAuth 2.0 / OIDC, GNews API v4, NewsAPI v2

---

## Repository Structure

```text
pulsewire/
├── frontend/                              # React 19 + TypeScript + Vite SPA
│   ├── src/
│   │   ├── api/client.ts                  # In-memory access token, single-flight refresh, typed API client
│   │   ├── context/AuthContext.tsx        # Centralized auth & session restoration state
│   │   ├── components/
│   │   │   ├── auth/                      # LoginView, SignupView, VerifyEmailView, OAuthCallbackView, ProtectedRoute
│   │   │   ├── profile/                   # ProfilePreferencesView
│   │   │   ├── ArticleCard.tsx            # Feed card + Gemini/extractive summary panel
│   │   │   ├── ReadingModal.tsx           # Distraction-free reader + Ask the Article Q&A
│   │   │   ├── DiscoveryChat.tsx          # Multi-article RAG discovery bar
│   │   │   ├── SavedView.tsx              # Authenticated bookmarks & reading history views
│   │   │   └── Header.tsx / CategoryBar.tsx
│   │   └── utils/                         # Auth validation, formatting, theme helpers
│   └── tests/                             # Vitest component & auth flow suites
│
├── backend-node/                          # Express + TypeScript API Gateway
│   ├── src/
│   │   ├── app.ts / server.ts             # Helmet, CORS, trust proxy, startup index check, graceful shutdown
│   │   ├── config/                        # Zod env loader, Atlas connection, auth & user-data index bootstrap
│   │   ├── controllers/                   # Health, Auth, Google OAuth, Users, News, Bookmarks/History, AI
│   │   ├── middleware/                    # JWT auth guard, endpoint rate limiters, centralized error handler
│   │   ├── models/ / repositories/        # MongoDB schemas & scoped repositories
│   │   ├── services/                      # JWT/token rotation, Brevo, OTP, Google OIDC, GNews+NewsAPI, AI client
│   │   ├── validators/                    # Strict Zod request schemas
│   │   └── utils/                         # AppError, cookies, HMAC OTP, PKCE/OAuth, article normalization
│   └── tests/                             # Jest + Supertest unit and integration suites
│
└── ai-service/                            # Internal FastAPI AI + RAG Microservice
    ├── app/
    │   ├── main.py / config.py / schemas.py
    │   ├── api/routes.py                  # /health + X-Internal-Secret /internal/* routes
    │   ├── prompts/templates.py           # Grounding instructions & prompt-injection delimiters
    │   ├── services/                      # Chunking, embeddings, ChromaDB vector repo, ingestion, retrieval, RAG, summarizer, eval
    │   └── utils/security.py              # Internal secret check, SSRF guard, delimiter neutralization, secret redaction
    ├── eval/                              # Live 30-question RAG Guardrails & Reliability eval runner
    └── tests/                             # Pytest suites (API, chunking, SSRF, prompt injection, Chroma persistence)
```

---

## Local Setup & Installation

### Prerequisites
- **Node.js** 20+ and **npm**
- **Python** 3.11–3.13
- **MongoDB Atlas** (or MongoDB replica set supporting multi-document transactions)
- API credentials as needed:
  - `GNEWS_API_KEY` and/or `NEWS_API_KEY` for live headlines
  - `GEMINI_API_KEY` from [Google AI Studio](https://aistudio.google.com/apikey) for live Gemini Q&A, discovery, and summarization
  - `BREVO_API_KEY` + verified `BREVO_SENDER_EMAIL` for live email OTP delivery
  - `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET` for Google Sign-In

### 1. Clone the repository
```bash
git clone https://github.com/Mohd-Abd-Khan/pulsewire.git
cd pulsewire
```

### 2. Configure & Install Express Backend (`backend-node/`)
```bash
cd backend-node
npm install
cp .env.example .env
```
Populate required secrets in `backend-node/.env` (generate 32+ byte random secrets with `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`). Ensure `AI_INTERNAL_SECRET` matches `ai-service/.env`.

### 3. Configure & Install Python AI Service (`ai-service/`)
```bash
cd ../ai-service
python -m venv .venv
# Windows PowerShell:
.\.venv\Scripts\Activate.ps1
# macOS / Linux:
# source .venv/bin/activate

pip install -e ".[dev]"
cp .env.example .env
```
Set `AI_INTERNAL_SECRET` (matching `backend-node/.env`) and `GEMINI_API_KEY` in `ai-service/.env`. First execution downloads `sentence-transformers/all-MiniLM-L6-v2` (~90 MB) into the local HuggingFace cache.

### 4. Configure & Install Frontend (`frontend/`)
```bash
cd ../frontend
npm install
cp .env.example .env
```
Leave `VITE_API_BASE_URL` blank in local dev to route `/api/*` requests seamlessly through the Vite dev proxy to `http://localhost:5000`.

---

## Environment Variables

Never commit `.env` files. All `.env` files are ignored via `.gitignore`.

### Express Backend (`backend-node/.env`)
| Variable | Default / Required | Description |
| --- | --- | --- |
| `PORT` / `NODE_ENV` | `5000` / `development` | Express server port and runtime environment |
| `CORS_ORIGIN` / `FRONTEND_URL` | `http://localhost:5173` | Allowed frontend origin and OAuth callback redirect base |
| `TRUST_PROXY` / `RATE_LIMIT_STORE` | `false` / `memory` | Reverse-proxy trust hop setting and rate-limiter store adapter |
| `MONGODB_URI` / `MONGODB_DB_NAME` | Required / `news_aggregator` | MongoDB Atlas connection string and database name |
| `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET` | Required (32+ chars) | Signing secrets for access JWTs and refresh tokens |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `pulsewire-api` / `pulsewire-client` | JWT claims validation issuer and audience |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_DAYS` | `15m` / `7` | Access token TTL and refresh token session window |
| `OTP_HMAC_SECRET` | Required (32+ chars) | HMAC-SHA256 secret for 6-digit email OTP hashing |
| `OTP_EXPIRY_MINUTES` / `OTP_RESEND_COOLDOWN_SECONDS` / `OTP_MAX_ATTEMPTS` | `5` / `60` / `5` | OTP lifetime, resend cooldown, and verification attempt cap |
| `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` / `BREVO_SENDER_NAME` | Optional at boot / `PulseWire` | Brevo transactional API key and verified sender configuration |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` / `OAUTH_TX_SECRET` | Optional at boot | Google OAuth 2.0 credentials, callback URI, and 32+ char TX cookie secret |
| `GNEWS_API_KEY` / `NEWS_API_KEY` / `NEWSAPI_COUNTRY` | Optional at boot / `us` | Upstream news aggregation provider keys and country filter |
| `AI_SERVICE_URL` / `AI_INTERNAL_SECRET` / `AI_REQUEST_TIMEOUT_MS` | `http://127.0.0.1:8000` / 16+ chars / `25000` | Internal Python AI service connection and shared secret |

### Python AI Service (`ai-service/.env`)
| Variable | Default | Description |
| --- | --- | --- |
| `AI_HOST` / `AI_PORT` / `AI_INTERNAL_SECRET` | `127.0.0.1` / `8000` / Required | Internal bind host, port, and shared secret matching Express |
| `GEMINI_API_KEY` / `GEMINI_MODEL` | Optional (enables Gemini) / `gemini-3.5-flash-lite` | Google Gemini API key and target generation model |
| `GEMINI_TEMPERATURE` / `GEMINI_MAX_OUTPUT_TOKENS` / `GEMINI_TIMEOUT_SECONDS` | `0.2` / `700` / `20.0` | Gemini sampling, token limit, and upstream request timeout |
| `EMBEDDING_MODEL` | `sentence-transformers/all-MiniLM-L6-v2` | Sentence Transformers model for 384-dim document & query vectors |
| `CHROMA_PERSIST_DIR` / `CHROMA_COLLECTION_NAME` | `./data/chroma` / `pulsewire_articles` | Persistent ChromaDB directory and collection name |
| `CHUNK_SIZE_CHARS` / `CHUNK_OVERLAP_CHARS` / `RAG_TOP_K` / `RAG_MIN_RELEVANCE_SCORE` | `900` / `150` / `6` / `0.25` | Chunking window, retrieval count, and cosine similarity cutoff |

---

## Running the Application Locally

Start all three services in separate terminals:

```powershell
# Terminal 1 — Python AI Service (:8000)
cd ai-service
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Express Backend (:5000)
cd backend-node
npm run build
npm start   # or: npm run dev

# Terminal 3 — React Frontend (:5173)
cd frontend
npm run dev
```

Open `http://localhost:5173` in your browser.

---

## Testing & Verification

### Automated Suites (196 Total Tests Passing)
```powershell
# Express Backend — Typecheck, Build & Jest (27 suites, 166 tests)
cd backend-node
npm run typecheck
npm run build
npm test -- --runInBand

# Frontend — Typecheck, Build & Vitest (3 files, 15 tests)
cd frontend
npm run typecheck
npm run build
npm test

# Python AI Service — Pytest & Mypy (15 tests, 26 files static typed)
cd ai-service
.\.venv\Scripts\python.exe -m pytest -v
.\.venv\Scripts\python.exe -m mypy app tests
```

### Live RAG Guardrails & Reliability Evaluation
With `GEMINI_API_KEY` configured in `ai-service/.env`, run the 30-query live evaluation suite (`20` answerable Ask-Article & Discover queries + `10` unanswerable, empty-context, and prompt-injection cases):
```powershell
cd ai-service
.\.venv\Scripts\python.exe eval/rag_eval.py
```
Recorded live baseline on `gemini-3.5-flash-lite` + `all-MiniLM-L6-v2`: **20/20** grounded answers with citations, **10/10** safe refusals/injection blocks, **`954.5 ms` median latency**.

---

## Express API Reference

### Implemented Endpoints
| Method | Endpoint | Auth | Description |
| --- | --- | --- | --- |
| `GET` | `/api/health` | Public | Returns Express status, MongoDB Atlas ping, `newsProvider`, and `aiService` readiness |
| `POST` | `/api/auth/signup` | Public | Registers local account and sends 6-digit Brevo OTP email |
| `POST` | `/api/auth/verify-email` | Public | Verifies OTP transactionally, activates account, and issues tokens/cookie |
| `POST` | `/api/auth/resend-otp` | Public | Re-issues verification OTP respecting 60s cooldown and 5/hr cap |
| `POST` | `/api/auth/login` | Public | Authenticates verified local user and issues access token + refresh cookie |
| `POST` | `/api/auth/refresh` | Cookie | Rotates refresh token and issues a fresh access JWT |
| `POST` | `/api/auth/logout` | Cookie | Revokes refresh token family and clears refresh cookie |
| `GET` | `/api/auth/google` | Public | Initiates Google OAuth 2.0 + PKCE (`S256`) flow |
| `GET` | `/api/auth/google/callback` | Public | Validates state/nonce/ID token, resolves account, sets cookie, redirects to `/auth/callback` |
| `GET` | `/api/auth/me` | Bearer | Returns the authenticated user's public profile and preferences |
| `PATCH` | `/api/users/me` | Bearer | Updates authenticated user display name or avatar URL |
| `PATCH` | `/api/users/me/preferences` | Bearer | Updates preferred categories, default category, topics, theme, or summary length |
| `GET` | `/api/news` | Public | Paginated, deduplicated GNews + NewsAPI feed (`Tech`, `Finance`, `Global`, `Sports`) |
| `GET` | `/api/news/:id` | Public | Resolves article detail from cache, user data, or ChromaDB persistence |
| `GET` | `/api/bookmarks` | Bearer | Lists authenticated user's bookmarks |
| `POST` | `/api/bookmarks` | Bearer | Saves bookmark for authenticated user (duplicate-safe) |
| `DELETE` | `/api/bookmarks/:id` | Bearer | Deletes bookmark scoped to authenticated user |
| `GET` | `/api/history` | Bearer | Lists authenticated user's reading history |
| `POST` | `/api/history` | Bearer | Records or updates article `viewedAt` timestamp for authenticated user |
| `GET` | `/api/ai/health` | Bearer | Returns detailed internal FastAPI AI service diagnostics |
| `POST` | `/api/ai/ask-article` | Bearer | Grounded Q&A on a single article (direct-context or article-isolated RAG) |
| `POST` | `/api/ai/discover` | Bearer | Multi-article semantic discovery over ChromaDB + Gemini synthesis with citations |
| `POST` | `/api/ai/summarize` | Bearer | Generates `short`, `medium`, or `detailed` summary with extractive fallback |

### Planned Endpoints (Upcoming Phases 2–3)
| Method | Endpoint | Phase | Planned Purpose |
| --- | --- | --- | --- |
| `GET` | `/api/news/:id/related` | Phase 2 | Cross-provider related coverage via ChromaDB cosine similarity |
| `GET` | `/api/intelligence/trending` | Phase 2 | Emerging topic clusters across recently ingested articles |
| `GET` | `/api/recommendations` | Phase 2 | Personalized "For You" ranking from preferences and reading history |
| `GET` / `PATCH` / `DELETE` | `/api/notifications*` | Phase 3 | User-scoped in-app notifications and unread state management |
| `GET` | `/api/analytics` | Phase 3 | User-scoped MongoDB reading trends, category breakdown, and bookmark stats |

---

## Current Known Limitations & Verification Notes

- **External Auth Live E2E Pending:** Live Brevo email inbox OTP receipt (`POST /api/auth/signup` with a real mailbox) and interactive Google OAuth consent in a live Chrome browser remain awaiting live manual verification (mocked integration tests and backend HTTP `/api/auth/google` checks pass).
- **Upstream News Preview Truncation:** Free-tier GNews and NewsAPI endpoints truncate full article bodies (`[+N chars]`); Reading Mode and AI answers clearly note when only preview text is available.
- **Country-Scoped NewsAPI General Feed:** NewsAPI `top-headlines` (`general` mapped to `Global`) is filtered by `NEWSAPI_COUNTRY` (`us` default), complemented by GNews global coverage.
- **Single-Writer ChromaDB Constraint:** Local embedded ChromaDB (`./data/chroma`) requires a single `uvicorn` worker or dedicated Chroma server mode if scaled horizontally in Phase 5.
