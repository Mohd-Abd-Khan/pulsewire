# PulseWire 2.0 — AI-Powered News Intelligence & RAG Platform

PulseWire 2.0 is a three-tier news aggregation, personalization, and retrieval-augmented generation (RAG) platform built with **React 19, TypeScript, Node.js/Express, Python/FastAPI, MongoDB Atlas, ChromaDB, Sentence Transformers, and Google Gemini**.

---

## Problem Statement

Modern news consumers face fragmented feeds, duplicate syndicated reporting across outlets, and generative AI wrappers that hallucinate beyond source articles. PulseWire 2.0 addresses these gaps by:
- Aggregating and deduplicating live headlines across multiple providers with deterministic article IDs.
- Surfacing **Trending Topics**, semantic **Similar News**, and user-scoped **For You** recommendations transparently without opaque black-box claims.
- Routing AI summarization, single-article Q&A, and multi-article discovery through a strict server-verified RAG pipeline with cosine similarity thresholds, prompt-injection delimiter fencing, citations, and explicit insufficient-evidence refusals.

---

## Implemented Features

- **Multi-Source Live News Aggregation:** Concurrent **GNews API v4** and **NewsAPI v2** fetching across `Tech`, `Finance`, `Global`, and `Sports` with SHA-256 URL deduplication, newest-first sorting, 60s caching, infinite scroll, and upstream quota/rate protection.
- **News Intelligence:**
  - **Similar News Detection (`GET /api/news/:id/related`):** Semantic related coverage in Reading Mode powered by ChromaDB cosine similarity and stored-embedding reuse.
  - **Trending Topics (`GET /api/news/trending`):** Deterministic multi-source entity/phrase scoring across `24h` and `7d` windows with partial-coverage disclosure.
  - **Personalized Recommendations (`GET /api/news/recommendations`):** Authenticated "For You" ranking blending explicit category/topic preferences, bookmarks, reading history decay, and article recency with truthful explanations.
- **AI + RAG Engine:**
  - **Article Summarization:** Adaptive `short`, `medium`, and `detailed` summaries via Google Gemini (`gemini-3.5-flash-lite`) with automatic extractive fallback.
  - **Ask the Article:** Grounded single-article Q&A using direct context or article-isolated ChromaDB retrieval (`where={"article_id": ...}`).
  - **Discover News:** Multi-article RAG search over ChromaDB with `>= 0.25` similarity filtering, per-article diversity caps, and source citations.
- **Authentication & User Data Isolation:**
  - Local signup/login with `bcryptjs` (cost 12) and Brevo 6-digit email OTP (`HMAC-SHA256`, 5-minute TTL, transactional verification).
  - Short-lived in-memory JWT access tokens (`15m`) paired with `HttpOnly` refresh-token rotation and family reuse revocation.
  - Google OAuth 2.0 / OIDC Authorization Code flow with PKCE (`S256`), `state`/`nonce`, and ID-token claim verification.
  - User-scoped bookmarks, reading history, profile settings, and feed/summary preferences in MongoDB Atlas.

---

## High-Level Architecture

```mermaid
flowchart LR
  FE["React 19 Frontend (Vite :5173)"] -->|"HTTPS JSON + Bearer JWT + HttpOnly Cookie"| BE["Express API Gateway (Node/TS :5000)"]
  BE -->|"MongoDB Driver"| DB[("MongoDB Atlas")]
  BE -->|"GNews + NewsAPI"| News["External News Feeds"]
  BE -->|"OAuth2/OIDC + Brevo SMTP"| Auth["Google & Brevo"]
  BE -->|"Internal HTTP + X-Internal-Secret"| AI["FastAPI AI Service (:8000)"]
  AI -->|"384-dim Vectors"| ST["SentenceTransformer (all-MiniLM-L6-v2)"]
  AI -->|"Cosine Search & Persistence"| Chroma[("ChromaDB")]
  AI -->|"Delimited RAG Prompts"| Gemini["Google Gemini API"]
```

For detailed data flows and service boundaries, see [docs/02-System-Architecture.md](docs/02-System-Architecture.md).

---

## Technology Stack

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, Lucide Icons, Vitest + React Testing Library
- **Application Backend:** Node.js 20+, Express 4, TypeScript, MongoDB Driver 7, Zod 4, `jsonwebtoken`, `bcryptjs`, `google-auth-library`, `helmet`, `express-rate-limit`, Jest + Supertest
- **AI / RAG Service:** Python 3.11–3.13, FastAPI, Uvicorn, Pydantic v2, `google-genai` (`gemini-3.5-flash-lite`), `sentence-transformers` (`all-MiniLM-L6-v2`), `chromadb`, BeautifulSoup4, Pytest + Mypy
- **External Providers:** MongoDB Atlas, Google Gemini API, Brevo Transactional Email API, Google OAuth 2.0, GNews API v4, NewsAPI v2

---

## Project Directory Structure

```text
pulsewire/
├── frontend/             # React 19 + TypeScript + Vite SPA
├── backend-node/         # Node.js + Express + TypeScript API gateway & auth server
├── ai-service/           # Internal Python FastAPI AI + RAG + ChromaDB microservice
├── docs/                 # Consolidated PulseWire 2.0 technical documentation
└── README.md             # Project entry point
```

*(Note: The repository also contains the pre-migration legacy `backend/` directory; it is unused by PulseWire 2.0 and scheduled for cleanup.)*

---

## Prerequisites & Local Setup

- **Node.js** 20+ and **npm**
- **Python** 3.11–3.13
- **MongoDB Atlas** cluster (or replica set supporting multi-document transactions)
- Provider keys as needed (`GNEWS_API_KEY` / `NEWS_API_KEY`, `GEMINI_API_KEY`, `BREVO_API_KEY` + sender email, `GOOGLE_CLIENT_ID` + `GOOGLE_CLIENT_SECRET`)

Copy each `.env.example` to `.env` before starting (`backend-node/.env.example`, `ai-service/.env.example`, `frontend/.env.example`), ensuring `AI_INTERNAL_SECRET` matches between `backend-node/.env` and `ai-service/.env`. See [docs/01-Getting-Started.md](docs/01-Getting-Started.md) for step-by-step installation and environment variable tables.

### Run Locally (3 Terminals)

```powershell
# Terminal 1 — Internal Python AI Service (:8000)
cd ai-service
.\.venv\Scripts\python.exe -m uvicorn app.main:app --host 127.0.0.1 --port 8000

# Terminal 2 — Express Backend (:5000)
cd backend-node
npm run dev

# Terminal 3 — React Frontend (:5173)
cd frontend
npm run dev
```

Open `http://localhost:5173`.

---

## Testing

Automated suites run offline using mocked databases, HTTP providers, and AI test doubles (**235 automated tests total**: **Frontend: 29**, **Node.js backend: 187**, **Python AI service: 19**). These are automated unit/integration test results, not live production integration tests:

```powershell
# Frontend — Typecheck + Vitest (6 files, 29 tests)
cd frontend && npm run typecheck && npm test

# Express Backend — Typecheck + Jest (30 suites, 187 tests)
cd backend-node && npm run typecheck && npm test

# Python AI Service — Mypy (22 files) + Pytest (19 tests)
cd ai-service
.\.venv\Scripts\python.exe -m mypy app
.\.venv\Scripts\python.exe -m pytest -q
```

Live 30-query Gemini RAG guardrail evaluation (`ai-service/eval/rag_eval.py`) also recorded **20/20** cited grounded answers and **10/10** safe refusals/injection blocks (`954.5 ms` median latency on `gemini-3.5-flash-lite`).

---

## Documentation

| Guide | Topics Covered |
|---|---|
| [01 — Getting Started](docs/01-Getting-Started.md) | Prerequisites, service setup, `.env` configuration, local startup, troubleshooting |
| [02 — System Architecture](docs/02-System-Architecture.md) | Three-tier design, Mermaid diagram, service ownership, end-to-end data flows |
| [03 — News Intelligence](docs/03-News-Intelligence.md) | GNews + NewsAPI aggregation, deduplication, Similar News, Trending Topics, Recommendations |
| [04 — AI & RAG](docs/04-AI-and-RAG.md) | Chunking, `all-MiniLM-L6-v2` embeddings, ChromaDB, Gemini RAG workflows, prompt-injection & SSRF guards |
| [05 — Authentication & User Management](docs/05-Authentication-and-User-Management.md) | Signup/login, Brevo OTP, JWT rotation, Google OAuth PKCE, profiles, bookmarks & history |
| [06 — API Reference](docs/06-API-Reference.md) | Complete Express (`/api/*`) and internal FastAPI (`/internal/*`) endpoint contracts |
| [07 — Deployment](docs/07-Deployment.md) | Vercel + Render + Atlas architecture, persistent disk rules, pending manifests |
| [08 — Testing & Security](docs/08-Testing-and-Security.md) | Test coverage, type checks, security controls, current engineering limitations |

---

## Deployment Overview & Known Limitations

- **Deployment Status:** Deployment is **not complete** — no live production URLs or deployment manifests (`frontend/vercel.json`, `backend-node/Dockerfile`, `ai-service/Dockerfile`, `render.yaml`) exist yet. See [docs/07-Deployment.md](docs/07-Deployment.md).
- **Known Limitations:**
  - Free-tier GNews/NewsAPI feeds supply truncated article previews (`[+N chars]`), and NewsAPI `general` (`Global`) is scoped by `NEWSAPI_COUNTRY`.
  - Live Brevo inbox OTP receipt and interactive live-browser Google OAuth consent remain awaiting live external verification (HTTP initiation and mocked E2E suites pass).
  - Express rate limiting (`memory`) and `ArticleCache` are single-process in-memory; ChromaDB requires `--workers 1` with persistent storage.
  - Dark-theme utility coverage is partial across secondary reader/modal components, and planned future modules (In-App Notifications, Reading Analytics Dashboard) are not yet implemented.
