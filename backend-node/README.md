# PulseWire 2.0 — Express.js Backend Foundation

Isolated Node.js + Express + TypeScript backend foundation for PulseWire 2.0.  
Runs independently on port `5000` without modifying or disrupting the existing FastAPI backend on port `8000`.

---

## Prerequisites

- **Node.js** 20+ (verified on Node.js 24)
- **npm** 10+
- **MongoDB Atlas** connection URI (for live database connectivity)

---

## Installation

```bash
cd backend-node
npm install
```

---

## Environment Configuration

Copy `.env.example` to `.env`:

```bash
cp .env.example .env
```

| Variable | Default | Description |
| --- | --- | --- |
| `PORT` | `5000` | HTTP port for the Express server (`1–65535`) |
| `NODE_ENV` | `development` | Runtime environment (`development`, `production`, `test`) |
| `CORS_ORIGIN` | `http://localhost:5173` | Allowed CORS origin(s), comma-separated |
| `MONGODB_URI` | `""` | MongoDB connection string (`mongodb://` or `mongodb+srv://`) |
| `MONGODB_DB_NAME` | `news_aggregator` | Target MongoDB database name |

---

## Development Startup

Start the Express server with hot reload (`tsx watch`):

```bash
cd backend-node
npm run dev
```

The server listens on `http://localhost:5000`.

---

## Production Build

Compile TypeScript to `dist/` and run with Node.js:

```bash
cd backend-node
npm run build
npm start
```

---

## Test Commands

Run the Jest + Supertest suite (uses mocked MongoDB driver):

```bash
cd backend-node
npm test
```

Run TypeScript typechecking without emitting output:

```bash
cd backend-node
npm run typecheck
```

---

## Health Endpoint

`GET /api/health`

Example response (`200 OK`) when MongoDB is connected:

```json
{
  "status": "ok",
  "service": "pulsewire-express-backend",
  "environment": "development",
  "database": {
    "status": "connected",
    "database": "news_aggregator"
  },
  "timestamp": "2026-12-05T01:50:00.000Z"
}
```

---

## Authentication Implementation Roadmap

Aligned with [docs/AUTHENTICATION_DESIGN.md](docs/AUTHENTICATION_DESIGN.md) (`Stage 2A` is a project tracking label for already-completed core utility modules and does not replace Stage 2 of the approved architecture document):

- **Stage 1 — Config, Zod Validation & Dependencies:** Completed (`src/config/env.ts`, `cookie-parser` in `src/app.ts`)
- **Stage 2A — Authentication Core Utilities:** Completed (`src/utils/password.ts`, `jwt.ts`, `otp.ts`, `oauth.ts`, `authCookies.ts`)
- **Stage 2B — Auth Indexes & Repositories:** Completed (`src/models/*`, `src/config/authIndexes.ts`, `src/repositories/*`)
- **Stage 3 — JWT Service, Refresh Rotation & Auth Middleware:** Completed (`src/services/jwt.service.ts`, `src/services/token.service.ts`, `src/middleware/auth.middleware.ts`)
- **Stage 4 — Brevo OTP + Local Auth APIs:** Completed (`src/services/brevo.service.ts`, `src/services/otp.service.ts`, `src/validators/auth.validators.ts`, `src/middleware/rateLimit.middleware.ts`, `src/controllers/auth.controller.ts`, `src/routes/auth.routes.ts`)
- **Stage 5 — Google OAuth/OIDC:** Completed (`src/services/googleOAuth.service.ts`, `src/services/googleAccount.service.ts`, `src/controllers/googleOAuth.controller.ts`, `src/routes/auth.routes.ts`)
- **Stage 6 — Profile & Preferences:** Completed (`src/validators/users.validators.ts`, `src/controllers/users.controller.ts`, `src/routes/users.routes.ts`, `GET /api/auth/me`)
- **Stage 7 — News Aggregation API:** Completed (`src/models/news.model.ts`, `src/utils/articleNormalization.ts`, `src/services/articleCache.service.ts`, `src/services/gnews.provider.ts`, `src/services/newsapi.provider.ts`, `src/services/articleResolver.service.ts`, `src/services/news.service.ts`, `src/validators/news.validators.ts`, `src/controllers/news.controller.ts`, `src/routes/news.routes.ts`)

### Stage 3–Stage 7 Service, Route & Security Behavior

- **JWT Authentication Service (`src/services/jwt.service.ts`):** Issues 15-minute `HS256` access tokens (`issueAccessTokenForUser`) and validates incoming access tokens + verified user eligibility (`authenticateAccessToken`), returning only the whitelisted `PublicUser` projection.
- **Transactional Refresh Rotation & Reuse Detection (`src/services/token.service.ts`):** Stores only `SHA-256` token hashes in `refresh_tokens`. `rotateRefreshToken` executes conditional revocation (`revokedAt: null`) and replacement insertion inside a MongoDB `ClientSession` transaction (failing safely with `503` if transactions are unsupported). On reuse of a revoked/replaced token, active tokens in that `familyId` are revoked (`reuse_detected`) and committed before returning `401`, leaving unrelated families unaffected. Also provides idempotent single-token, family, and user-wide revocation plus cookie clearing.
- **Auth Middleware (`src/middleware/auth.middleware.ts`):** `requireAuth` reads strictly from `Authorization: Bearer <token>` (ignoring query/body tokens), verifies claims and user eligibility, attaches minimal `req.user` (`PublicUser`), and delegates errors to centralized `errorHandler`.
- **Brevo Email OTP & Local Auth APIs (`src/services/brevo.service.ts`, `src/services/otp.service.ts`, `src/controllers/auth.controller.ts`, `src/routes/auth.routes.ts`):** Sends 6-digit OTP emails via Brevo SMTP API (`8000ms` timeout, safe `503` error mapping, lazy `validateBrevoConfig()`), stores only HMAC-SHA256 OTP hashes with 5-minute expiry, 5 max attempts, 60-second resend cooldown, 5/hour resend cap, and atomic in-flight reservation so Brevo failures preserve valid prior OTPs without cooldown/hourly-cap penalties. Mounts `POST /api/auth/signup`, `/verify-email`, `/resend-otp`, `/login`, `/refresh`, and `/logout` protected by Zod `.strict()` validators and `express-rate-limit` middleware.
- **Google OAuth 2.0 / OIDC (`src/services/googleOAuth.service.ts`, `src/services/googleAccount.service.ts`, `src/controllers/googleOAuth.controller.ts`):** Implements `GET /api/auth/google` and `GET /api/auth/google/callback` using Authorization Code Flow with OIDC, PKCE (`S256`), cryptographic `state` and `nonce`, a 5-minute signed `HttpOnly` transaction cookie (`pulsewire_oauth_tx`), and `google-auth-library` ID-token validation (`iss`, `aud`, `exp`, `nonce`, `email_verified === true`). Resolves existing Google accounts, verified local linking (preserving user ID and `passwordHash`), transactional unverified local collision conversion (`passwordHash: null`, `authProviders: ["google"]`, OTP deletion), and new account creation. Sets `pulsewire_refresh` (`HttpOnly`, `SameSite=Lax`, `Path=/api/auth`) and redirects to `${FRONTEND_URL}/auth/callback` without putting tokens in the URL. Frontend `/auth/callback` handling (calling `POST /api/auth/refresh` for an in-memory access token) is out of scope for this backend stage. Required env vars (validated lazily when invoked): `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`, `FRONTEND_URL`, and `OAUTH_TX_SECRET` (minimum 32 characters).
- **Authenticated Profile & Preferences APIs (`src/validators/users.validators.ts`, `src/controllers/users.controller.ts`, `src/routes/users.routes.ts`):** Exposes `GET /api/auth/me`, `PATCH /api/users/me`, and `PATCH /api/users/me/preferences` protected by `requireAuth` (`missingUserStatus: 404` so deleted users return `404` and DB outages return `503`). Enforces strict Zod validation rejecting immutable fields (`email`, `isEmailVerified`, `authProviders`, `googleId`, `passwordHash`, `_id`), trims/sanitizes names (`2–80` chars, HTML stripped), validates `http(s)://` `avatarUrl` (`<= 500` chars or `null`), and atomically updates partial preference fields (`preferredCategories`, `defaultCategory`, `preferredTopics` deduped up to `15` items of `2–40` chars, `theme`, `summaryLength`) plus `updatedAt`.
- **News Aggregation API (`src/services/gnews.provider.ts`, `src/services/newsapi.provider.ts`, `src/services/news.service.ts`, `src/controllers/news.controller.ts`, `src/routes/news.routes.ts`):** Exposes `GET /api/news` and `GET /api/news/:id` combining **GNews API v4** (`GNEWS_API_KEY`) and **NewsAPI v2** (`NEWS_API_KEY`, optional `NEWSAPI_COUNTRY` defaulting to `us`). Both keys are optional at startup and validated lazily (`503` only if neither provider is configured); upstream failures fall back cleanly to the healthy provider (`502` if all enabled providers fail). Preserves legacy category mapping (`Tech`, `Finance`, `Global`, `Sports`), article normalization (`sha256(url.trim().toLowerCase())[:16]`, truncation & `[Removed]` filtering, deduplication), newest-first date sorting, bounded over-fetch pagination, bounded 1000-article cache, 60-second bounded combined feed TTL cache, NewsAPI in-flight coalescing + `429` cooldown, and concurrency-safe `1.15s` GNews request spacing. Note: NewsAPI's `general` category scoped by `country` returns regional top headlines rather than worldwide coverage.
- **Authenticated Bookmarks & Reading History APIs (`src/config/userDataIndexes.ts`, `src/models/userData.model.ts`, `src/repositories/userData.repository.ts`, `src/services/articleResolver.service.ts`, `src/services/userData.service.ts`, `src/validators/userData.validators.ts`, `src/controllers/userData.controller.ts`, `src/routes/userData.routes.ts`):** Exposes JWT-protected `GET /api/bookmarks`, `POST /api/bookmarks`, `DELETE /api/bookmarks/:id`, `GET /api/history`, and `POST /api/history` scoped exclusively to `req.user.id` (`401` when unauthenticated; client-supplied `userId` rejected with `400`). Preserves the legacy `bookmarks` and `reading_history` MongoDB collections and their four indexes (`uniq_user_bookmark`, `user_bookmarks_recent`, `uniq_user_history`, `user_history_recent`) without touching existing `demo-user-01` records. Resolves articles server-side from `ArticleCache` and the authenticated user's persisted records, accepting HTML-sanitized fallback payloads only when `sha256(url.trim().toLowerCase())[:16] === articleId` (`404` otherwise), and handles concurrent duplicate-key races (`E11000`) idempotently.
- **Internal AI + RAG Integration (`src/services/aiClient.service.ts`, `src/services/ai.service.ts`, `src/middleware/aiRateLimit.middleware.ts`, `src/validators/ai.validators.ts`, `src/controllers/ai.controller.ts`, `src/routes/ai.routes.ts`):**
  - Architecture flow: `Frontend (React) -> Express API (/api/ai/*) -> Internal Python FastAPI AI Service (ai-service/)`.
  - Authenticated Express endpoints (JWT `requireAuth` + per-user rate limit `AI_RATE_LIMIT_MAX_REQUESTS` per `AI_RATE_LIMIT_WINDOW_MS`):
    - `GET /api/ai/health` — Diagnostics status (`ok` / `unavailable` / `unconfigured`) proxied from Python `GET /health`.
    - `POST /api/ai/ask-article` — Resolves `articleId` strictly from server `ArticleCache` or user-owned MongoDB records (`404` if unknown; never forwards arbitrary client text) and forwards to Python `/internal/ai/ask-article`.
    - `POST /api/ai/discover` — Supplies cached seed articles and queries Python `/internal/ai/discover` for multi-article Gemini RAG with source citations.
    - `POST /api/ai/summarize` — Resolves `articleId` strictly server-side, applies `summaryLength` (defaulting to user's saved `preferences.summaryLength`), and calls Python `/internal/ai/summarize` (with safe extractive fallback on minimal text or Gemini outage).
  - Automatic non-blocking background article ingestion (`ingestArticlesInBackground`) syncs newly fetched news feeds to Python `/internal/articles/ingest` using `X-Internal-Secret` (`AI_INTERNAL_SECRET`) without blocking `/api/news` if the AI service is offline.
  - Setup & running both services: start `ai-service/` (`cd ai-service && .venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000`) with matching `AI_INTERNAL_SECRET`, set `AI_SERVICE_URL` and `AI_INTERNAL_SECRET` in `backend-node/.env`, then start Express (`npm run dev` or `npm start`). Note: first live embedding run in `ai-service` downloads `sentence-transformers/all-MiniLM-L6-v2` (~90MB), and external news feeds often supply truncated previews rather than full publisher bodies.
