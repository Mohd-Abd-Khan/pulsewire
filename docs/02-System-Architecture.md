# System Architecture

PulseWire 2.0 separates user-facing presentation, application security/business logic, and vector/LLM intelligence into three distinct services.

---

## High-Level Architecture Diagram

```mermaid
flowchart LR
  Browser["React Frontend (Vite + TypeScript :5173)"]
  Express["Express API Gateway (Node.js + TypeScript :5000)"]
  AI["Python AI Service (FastAPI :8000)"]
  Mongo[("MongoDB Atlas (news_aggregator)")]
  Chroma[("ChromaDB Persistent Store + stats.json")]
  ST["SentenceTransformer (all-MiniLM-L6-v2)"]
  Gemini["Google Gemini API (google-genai)"]
  NewsAPIs["GNews API v4 + NewsAPI v2"]
  AuthAPIs["Google OAuth 2.0 + Brevo SMTP API"]

  Browser -->|"JSON HTTP + Bearer JWT + HttpOnly Cookie"| Express
  Express -->|"MongoDB Driver (Transactions & Verified Indexes)"| Mongo
  Express -->|"Concurrent HTTPS + Spacing & Cooldown"| NewsAPIs
  Express -->|"PKCE OIDC + Transactional Email"| AuthAPIs
  Express -->|"Internal HTTP + X-Internal-Secret"| AI
  AI -->|"384-dim Normalized Embeddings"| ST
  AI -->|"Cosine Similarity Search & Metadata CRUD"| Chroma
  AI -->|"Grounded System + Delimited Context Prompts"| Gemini
```

---

## Component Responsibilities

### 1. React Frontend (`frontend/`)
- **Technology:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons.
- **Routing & Views (`src/App.tsx`):** History-API routing mapping `/` (Discover), `/trending` (Trending Topics), `/for-you` (Personalized Recommendations), `/bookmarks`, `/history`, `/profile`, `/login`, `/signup`, `/verify-email`, and `/auth/callback`.
- **Auth & Token Lifecycle (`src/api/client.ts`, `src/context/AuthContext.tsx`):**
  - Stores JWT access tokens strictly in JavaScript memory (`inMemoryAccessToken`)—never in `localStorage` or `sessionStorage`.
  - Uses `credentials: "include"` to send the `HttpOnly` refresh cookie (`pulsewire_refresh`).
  - Deduplicates concurrent `401` refresh calls via `refreshAccessTokenSingleFlight()` to avoid triggering refresh-token reuse detection.
- **Strict Boundary:** Communicates exclusively with `backend-node/` over `/api/*`. Never accesses MongoDB, Brevo, Gemini, news API keys, or `ai-service/` directly.

### 2. Node.js Express Backend (`backend-node/`)
- **Technology:** Node.js, Express 4, TypeScript, Zod 4, MongoDB Node Driver 7.
- **Startup & Shutdown (`src/server.ts`, `src/app.ts`):**
  - Connects to MongoDB Atlas and runs `ensureAuthIndexes()` + `ensureUserDataIndexes()` **before** opening the HTTP port.
  - Configures `helmet` (strict CSP, `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: no-referrer`, production HSTS), `trust proxy`, `cors` (`credentials: true`), `100kb` JSON limits, and `10s` bounded graceful shutdown.
- **Core Responsibilities:**
  - Authentication (local bcrypt + Brevo OTP, JWT access tokens, transactional refresh rotation with reuse detection, Google OAuth 2.0 + PKCE `S256`).
  - User-scoped persistence (`users`, `bookmarks`, `reading_history`).
  - Concurrent GNews + NewsAPI aggregation, normalization, deduplication, and 60s caching.
  - Deterministic Trending Topics (`trendingTopics.service.ts`) and Personalized Recommendations (`recommendations.service.ts`).
  - Trusted server-side article resolution (`articleResolver.service.ts`) and rate-limited proxy to `ai-service/`.

### 3. Python AI Service (`ai-service/`)
- **Technology:** Python 3.11–3.13, FastAPI, Pydantic v2, `sentence-transformers`, `chromadb`, `google-genai`, `beautifulsoup4`.
- **Security Gate:** Every `/internal/*` route validates `X-Internal-Secret` using constant-time `hmac.compare_digest` (`verify_internal_secret`). Only `GET /health` is unauthenticated.
- **Core Responsibilities:**
  - BeautifulSoup HTML sanitization, GNews truncation removal, and sentence-aware overlapping chunking (`900` chars / `150` overlap).
  - Lazy-loaded 384-dimensional normalized vector generation (`all-MiniLM-L6-v2`).
  - Persistent ChromaDB vector repository (`hnsw:space: cosine`) with `O(1)` `.stats.json` health tracking and idempotent `content_hash` deduplication.
  - Grounded **Ask the Article** Q&A, **Discover News** multi-article RAG, **Summarizer** (with extractive fallback), and **Similar News** embedding reuse (`intelligence.py`).

### 4. Data Stores
- **MongoDB Atlas (`news_aggregator`):** Stores `users`, `refresh_tokens`, `email_verification_otps`, `bookmarks`, and `reading_history`. Does **not** act as a global historical news archive.
- **ChromaDB (`./data/chroma`):** Persists chunk text, 384-dim embeddings, and normalized article metadata (`pulsewire_articles`), enabling vector retrieval, semantic Similar News, and post-restart article detail recovery (`GET /internal/articles/{id}`).

---

## Cross-Service Communication & Core Data Flows

1. **Session Restoration:** On load, `AuthContext` calls `POST /api/auth/refresh` (with `HttpOnly` cookie) -> Express rotates the refresh token transactionally in MongoDB and returns a fresh `15m` access JWT -> frontend fetches `GET /api/auth/me` to hydrate profile & preferences.
2. **News Fetch & Background Ingestion:** Public `GET /api/news` checks Express's 60s `combinedFeedCache`. On cache miss, Express queries GNews and NewsAPI concurrently, deduplicates and sorts articles, caches them in `ArticleCache` (max `1000`), returns JSON immediately, and fires non-blocking `ingestArticlesInBackground()` to `ai-service` `POST /internal/articles/ingest`.
3. **AI Q&A / Summarization Guardrail Flow:** Frontend sends `{ articleId, question }` or `{ articleId, summaryLength }` with Bearer JWT -> Express authenticates `req.user`, enforces per-user AI rate limiting, resolves the trusted article strictly server-side (`ArticleCache` -> user's MongoDB bookmarks/history -> Python `GET /internal/articles/{id}` verified against `sha256(url)`), and calls `ai-service` `/internal/ai/*`.
4. **Related Coverage Flow:** Opening `ReadingModal` triggers `GET /api/news/:id/related?limit=5` -> Express passes any cached `Article` to Python `POST /internal/intelligence/related` -> Python reuses stored ChromaDB chunk embeddings (avoiding model re-inference when indexed) and returns semantically similar, deduplicated articles.
