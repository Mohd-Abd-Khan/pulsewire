# Getting Started

This guide covers prerequisites, local installation, environment configuration, and running all three active PulseWire 2.0 services locally.

---

## Prerequisites

- **Node.js** 20+ and **npm** (`backend-node/` and `frontend/`)
- **Python** 3.11–3.13 (`ai-service/`)
- **MongoDB Atlas** cluster (or a local MongoDB replica set, required for multi-document transactions during OTP verification and refresh-token rotation)
- **External API Credentials** (optional for initial server boot, required for live external features):
  - **News feeds**: `GNEWS_API_KEY` ([GNews](https://gnews.io/)) and/or `NEWS_API_KEY` ([NewsAPI](https://newsapi.org/))
  - **Live Gemini AI**: `GEMINI_API_KEY` ([Google AI Studio](https://aistudio.google.com/apikey))
  - **Email OTP verification**: `BREVO_API_KEY` and a verified `BREVO_SENDER_EMAIL` (Brevo Dashboard)
  - **Google Sign-In**: `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (Google Cloud Console Web Application OAuth client)

---

## 1. Repository Setup

```bash
git clone https://github.com/Mohd-Abd-Khan/pulsewire.git
cd pulsewire
```

> **Note:** The active PulseWire 2.0 stack lives in `frontend/`, `backend-node/`, and `ai-service/`. The legacy `backend/` folder is not used by PulseWire 2.0.

---

## 2. Node.js Express Backend (`backend-node/`)

```bash
cd backend-node
npm install
cp .env.example .env
```

Generate cryptographically random 32+ byte secrets for local development:

```bash
node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
```

Configure `backend-node/.env` using [backend-node/.env.example](../backend-node/.env.example):

| Variable | Default / Requirement | Purpose |
|---|---|---|
| `PORT` | `5000` | Express HTTP listen port |
| `NODE_ENV` | `development` | `development`, `production`, or `test` |
| `CORS_ORIGIN` | `http://localhost:5173` | Comma-separated allowed browser origins |
| `TRUST_PROXY` | `false` | Reverse-proxy trust setting (`false`, `true`, `0–10`, `loopback`, etc.) |
| `RATE_LIMIT_STORE` | `memory` | Rate-limit store backend (`memory` currently supported) |
| `MONGODB_URI` | Required for persistence/auth | MongoDB connection string (`mongodb://` or `mongodb+srv://`) |
| `MONGODB_DB_NAME` | `news_aggregator` | Target MongoDB database |
| `FRONTEND_URL` | `http://localhost:5173` | Redirect base for Google OAuth completion (`/auth/callback`) |
| `COOKIE_CROSS_SITE` | `false` (commented) | Cross-site cookie flag (`true` allowed only when `NODE_ENV=production`) |
| `JWT_ACCESS_SECRET` | Required (32+ chars) | `HS256` signing secret for access tokens |
| `JWT_REFRESH_SECRET` | Required (32+ chars) | `HS256` signing secret for refresh tokens |
| `JWT_ISSUER` / `JWT_AUDIENCE` | `pulsewire-api` / `pulsewire-client` | JWT issuer and audience claims |
| `JWT_ACCESS_EXPIRES_IN` / `JWT_REFRESH_EXPIRES_DAYS` | `15m` / `7` | Access token TTL and refresh cookie lifetime (days) |
| `OTP_HMAC_SECRET` | 32+ chars when used | HMAC-SHA256 secret for 6-digit email OTP hashes |
| `OTP_EXPIRY_MINUTES` / `OTP_RESEND_COOLDOWN_SECONDS` / `OTP_MAX_ATTEMPTS` | `5` / `60` / `5` | Email OTP expiration, resend cooldown, and verification limit |
| `BREVO_API_KEY` / `BREVO_SENDER_EMAIL` / `BREVO_SENDER_NAME` | Optional at boot / `PulseWire` | Brevo Transactional Email API credentials |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` / `GOOGLE_CALLBACK_URL` / `OAUTH_TX_SECRET` | Optional at boot (`http://localhost:5000/api/auth/google/callback`) | Google OAuth 2.0 OIDC credentials and 32+ char TX cookie secret |
| `GNEWS_API_KEY` / `NEWS_API_KEY` / `NEWSAPI_COUNTRY` | Optional at boot / `us` | Upstream news keys and 2-letter ISO country filter |
| `AI_SERVICE_URL` / `AI_INTERNAL_SECRET` | `http://127.0.0.1:8000` / 16+ chars | Internal FastAPI URL and shared secret matching `ai-service/.env` |
| `AI_REQUEST_TIMEOUT_MS` / `AI_RATE_LIMIT_WINDOW_MS` / `AI_RATE_LIMIT_MAX_REQUESTS` | `25000` / `900000` / `30` | Internal AI timeout and per-user AI rate limit |

---

## 3. Python AI Service (`ai-service/`)

Create an isolated virtual environment and install dependencies:

```bash
cd ai-service
python -m venv .venv
```

Activate the environment and install editable + dev tools:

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

Configure `ai-service/.env` using [ai-service/.env.example](../ai-service/.env.example):

| Variable | Default | Purpose |
|---|---|---|
| `AI_HOST` / `AI_PORT` | `127.0.0.1` / `8000` | Bind host and port for internal FastAPI server |
| `AI_INTERNAL_SECRET` | Required (16+ chars) | Shared secret (`X-Internal-Secret`) matching `backend-node/.env` |
| `ENVIRONMENT` / `LOG_LEVEL` | `development` / `INFO` | `development`, `production`, or `test` |
| `GEMINI_API_KEY` | Optional (enables live Gemini) | Google Gemini API key (`google-genai` SDK) |
| `GEMINI_MODEL` | `gemini-3.5-flash-lite` | Target Gemini generation model |
| `GEMINI_TEMPERATURE` / `GEMINI_MAX_OUTPUT_TOKENS` | `0.2` / `700` | Sampling temperature and max output tokens |
| `GEMINI_TIMEOUT_SECONDS` / `GEMINI_MAX_RETRIES` | `20.0` / `1` | Upstream Gemini timeout and bounded retries |
| `EMBEDDING_MODEL` | `sentence-transformers/all-MiniLM-L6-v2` | Sentence Transformers model (384-dim vectors) |
| `CHROMA_PERSIST_DIR` (`CHROMA_PERSIST_DIRECTORY` alias) | `./data/chroma` | Local persistent ChromaDB storage directory |
| `CHROMA_COLLECTION_NAME` | `pulsewire_articles` | ChromaDB collection name |
| `CHUNK_SIZE_CHARS` / `CHUNK_OVERLAP_CHARS` | `900` / `150` | Sentence-aware chunking parameters |
| `DIRECT_CONTEXT_MAX_CHARS` / `RAG_MAX_CONTEXT_CHARS` | `1800` / `8000` | Direct-context cutoff and total prompt context cap |
| `RAG_TOP_K` / `RAG_MIN_RELEVANCE_SCORE` | `6` / `0.25` | Multi-article discovery top-K and cosine similarity floor |
| `MAX_INGEST_BATCH_SIZE` | `50` | Maximum articles per `/internal/articles/ingest` batch |

> **First-Run Model Download:** Startup performs no network downloads. The first live embedding, ingestion, discovery, or semantic related-news request lazy-loads `sentence-transformers/all-MiniLM-L6-v2` (~90 MB) into the local HuggingFace cache (`HF_HUB_DISABLE_XET=1` is enabled automatically for reliable HTTPS downloads).

---

## 4. React Frontend (`frontend/`)

```bash
cd frontend
npm install
cp .env.example .env
```

In [frontend/.env.example](../frontend/.env.example), leave `VITE_API_BASE_URL` blank for local development so `/api/*` calls use the Vite dev proxy (`http://localhost:5000`). Set `VITE_API_BASE_URL` only when targeting a separate API origin.

---

## 5. Running All Three Services Locally

Open three terminals from the repository root:

```powershell
# Terminal 1 — Python AI Service (:8000)
cd ai-service
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Express Backend (:5000)
cd backend-node
npm run dev

# Terminal 3 — React Frontend (:5173)
cd frontend
npm run dev
```

Verify the stack:
- Express health: `http://localhost:5000/api/health`
- Frontend app: `http://localhost:5173`

---

## Troubleshooting

- **MongoDB transaction error (`503` on OTP verify or refresh rotation):** Ensure `MONGODB_URI` points to a MongoDB Atlas cluster or local replica set. Standalone single-node MongoDB instances without replica-set oplogs do not support multi-document transactions.
- **AI endpoints return `503`:** Confirm `ai-service` is running on `:8000`, `AI_SERVICE_URL` points to it, and `AI_INTERNAL_SECRET` matches identically (minimum 16 characters) in both `backend-node/.env` and `ai-service/.env`.
- **Summaries return `Extractive Fallback`:** Either `GEMINI_API_KEY` is missing/rate-limited in `ai-service/.env`, or the upstream news feed provided fewer than 35 characters of body text.
- **Google OAuth redirect mismatch:** Confirm Google Cloud Console Authorized Redirect URI matches `GOOGLE_CALLBACK_URL` (`http://localhost:5000/api/auth/google/callback`) and Authorized JavaScript Origin includes `http://localhost:5173`.
