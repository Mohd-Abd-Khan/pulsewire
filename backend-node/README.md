# PulseWire 2.0 — Express Backend (`backend-node/`)

Node.js + Express + TypeScript API gateway and application backend for PulseWire 2.0 (default port `5000`).

For architecture, authentication internals, and full endpoint contracts, see the central documentation:
- [Getting Started](../docs/01-Getting-Started.md)
- [News Intelligence](../docs/03-News-Intelligence.md)
- [Authentication & User Management](../docs/05-Authentication-and-User-Management.md)
- [API Reference](../docs/06-API-Reference.md)
- [Historical Auth Spec](docs/AUTHENTICATION_DESIGN.md)

---

## Prerequisites & Setup

- **Node.js** 20+ and **npm**
- **MongoDB Atlas** cluster (or local replica set supporting multi-document transactions)

```bash
cd backend-node
npm install
cp .env.example .env
```

---

## Environment Configuration

Configure `backend-node/.env` from [.env.example](.env.example). Core groups:

- **Server & Proxy:** `PORT` (`5000`), `NODE_ENV` (`development`), `CORS_ORIGIN` (`http://localhost:5173`), `TRUST_PROXY` (`false`), `RATE_LIMIT_STORE` (`memory`), `FRONTEND_URL` (`http://localhost:5173`), optional `COOKIE_CROSS_SITE` (`false`).
- **Database:** `MONGODB_URI`, `MONGODB_DB_NAME` (`news_aggregator`).
- **JWT & OTP Secrets (32+ chars):** `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `OTP_HMAC_SECRET`, `OAUTH_TX_SECRET`.
- **Optional Provider Credentials (validated lazily on use):**
  - Brevo OTP: `BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME` (`PulseWire`)
  - Google OAuth 2.0: `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_CALLBACK_URL`
  - News Feeds: `GNEWS_API_KEY`, `NEWS_API_KEY`, `NEWSAPI_COUNTRY` (`us`)
  - Internal AI Service: `AI_SERVICE_URL` (`http://127.0.0.1:8000`), `AI_INTERNAL_SECRET` (16+ chars, must match `ai-service/.env`), `AI_REQUEST_TIMEOUT_MS` (`25000`), `AI_RATE_LIMIT_WINDOW_MS` (`900000`), `AI_RATE_LIMIT_MAX_REQUESTS` (`30`)

See [Getting Started](../docs/01-Getting-Started.md) for the complete variable table and secret generation command.

---

## Startup

```bash
# Development (tsx watch)
npm run dev

# Production build & run
npm run build
npm start
```

Verify readiness at `http://localhost:5000/api/health`.

---

## Testing & Verification

Automated tests run offline with mocked MongoDB and HTTP providers (**187 automated tests** across `30` Jest suites; not live production integration tests):

```bash
npm run typecheck   # tsc --noEmit
npm test            # jest --runInBand (30 suites, 187 tests)
```

---

## API Routes Summary

All route schemas, query limits, and error payloads are documented in [API Reference](../docs/06-API-Reference.md):
- **Health:** `GET /api/health`
- **Auth & Session:** `/api/auth/{signup,verify-email,resend-otp,login,refresh,logout,google,google/callback,me}`
- **User Profile & Preferences:** `PATCH /api/users/me`, `PATCH /api/users/me/preferences`
- **News & Intelligence:** `GET /api/news`, `GET /api/news/trending`, `GET /api/news/recommendations`, `GET /api/news/:id/related`, `GET /api/news/:id`
- **Bookmarks & History:** `GET/POST /api/bookmarks`, `DELETE /api/bookmarks/:id`, `GET/POST /api/history`
- **AI Proxy (authenticated):** `GET /api/ai/health`, `POST /api/ai/{ask-article,discover,summarize}`
