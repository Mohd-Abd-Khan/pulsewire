# Deployment Guide

This document describes the recommended production topology for PulseWire 2.0, the runtime hooks already implemented in code, and the deployment configuration artifacts that are **still pending**.

---

## Recommended Production Topology

```mermaid
flowchart LR
  Client["Browser Users"]
  Vercel["Vercel Static SPA (frontend/)"]
  RenderExpress["Render Web Service (backend-node/ Express)"]
  RenderAI["Render Private/Internal Service (ai-service/ FastAPI)"]
  Atlas[("MongoDB Atlas")]
  Disk[("Render Persistent Disk (/data/chroma)")]

  Client -->|"HTTPS"| Vercel
  Client -->|"HTTPS CORS + Bearer + HttpOnly Cookie"| RenderExpress
  RenderExpress -->|"mongodb+srv TLS"| Atlas
  RenderExpress -->|"Private URL + X-Internal-Secret"| RenderAI
  RenderAI -->|"--workers 1"| Disk
```

---

## Implementation Status vs Pending Deployment Work

| Component | Already Implemented in Code | Pending / Required Before Production Deploy |
|---|---|---|
| **Frontend (`frontend/`)** | `npm run build` (`tsc -b && vite build`), `VITE_API_BASE_URL` env parameterization in [client.ts](../frontend/src/api/client.ts) | **Missing `frontend/vercel.json`** SPA rewrite rule (`/* -> /index.html`). Without it, direct refreshes on `/trending`, `/for-you`, `/bookmarks`, `/history`, `/profile`, `/login`, or `/auth/callback` will 404 on Vercel. |
| **Express (`backend-node/`)** | `npm run build` / `npm start`, dynamic `PORT`, Zod-validated `CORS_ORIGIN`, `TRUST_PROXY`, `COOKIE_CROSS_SITE`, `helmet`, startup DB index check, `10s` graceful shutdown | **Missing `backend-node/Dockerfile` and `render.yaml`**. In-memory rate limiting (`RATE_LIMIT_STORE=memory`) and volatile `ArticleCache` restrict Express to a single instance unless a Redis store adapter is added. |
| **AI Service (`ai-service/`)** | `pyproject.toml`, lazy `SentenceTransformer` load, `CHROMA_PERSIST_DIR` / `CHROMA_PERSIST_DIRECTORY` alias, `X-Internal-Secret` guard, `O(1)` health stats | **Missing `ai-service/Dockerfile` and `render.yaml`**. Default `AI_HOST=127.0.0.1` must be overridden with `--host 0.0.0.0 --port $PORT` and `--workers 1` in cloud containers. |

> **Important:** PulseWire 2.0 has **not** yet been deployed to live Vercel or Render hosts from this repository; CI/CD workflows and Docker manifests are not yet present.

---

## Platform-Specific Requirements

### 1. Vercel Frontend (`frontend/`)
- Build command: `npm run build` -> output directory `dist`.
- Set `VITE_API_BASE_URL` to the public HTTPS URL of the Express Render service (unless routing `/api/*` through Vercel rewrites).
- **SPA Fallback Required:** Add `frontend/vercel.json` rewriting non-asset paths to `/index.html` so browser navigation and Google OAuth redirects (`/auth/callback`) resolve cleanly.

### 2. Render Express Backend (`backend-node/`)
- Build command: `npm ci && npm run build`; Start command: `npm start`.
- Required production environment settings in [env.ts](../backend-node/src/config/env.ts):
  - `NODE_ENV=production`
  - `TRUST_PROXY=1` (or exact proxy hop count behind Render's edge) so `express-rate-limit` and `req.ip` read client IPs accurately.
  - `CORS_ORIGIN=<exact https://your-frontend.vercel.app>` (wildcards `*` are blocked when `COOKIE_CROSS_SITE=true`).
  - `FRONTEND_URL=<exact https://your-frontend.vercel.app>` and `GOOGLE_CALLBACK_URL=https://<express-host>/api/auth/google/callback`.
  - `COOKIE_CROSS_SITE=true` **only** when frontend and Express are hosted on different domains over HTTPS (`SameSite=None; Secure` for `pulsewire_refresh`). Note: [backend-node/.env.example](../backend-node/.env.example) advises adding CSRF protection when cross-site cookies are enabled; if same-domain `/api` rewrites are used on Vercel instead, `COOKIE_CROSS_SITE` can remain `false` (`SameSite=Lax`).
  - Matching `AI_SERVICE_URL` and `AI_INTERNAL_SECRET` pointing privately to `ai-service/`.

### 3. Render Python AI Service (`ai-service/`)
- Start command must bind `0.0.0.0:$PORT` with a single worker process:
  ```bash
  uvicorn app.main:app --host 0.0.0.0 --port $PORT --workers 1
  ```
- **ChromaDB Persistence:** Mount a persistent Render disk (e.g. `/var/data/chroma`) and set `CHROMA_PERSIST_DIR=/var/data/chroma` so indexed articles and `pulsewire_articles.stats.json` survive deploys/restarts.
- **Single-Worker Lock Constraint:** Embedded `chromadb.PersistentClient` should run with `--workers 1` to avoid SQLite/HNSW lock contention.
- **Memory Sizing:** PyTorch + `sentence-transformers/all-MiniLM-L6-v2` + ChromaDB generally exceed a 512 MB starter container footprint during model loading and inference; plan container RAM sizing accordingly and consider pre-downloading model weights in the Docker image build step.
- **Internal Security:** Keep `ai-service` unexposed to end users (or strictly protected by `AI_INTERNAL_SECRET` >= 16 chars) and configure Render health checks against `GET /health`.

### 4. MongoDB Atlas
- Requires an Atlas cluster (or replica set) supporting multi-document transactions.
- Ensure network access allows outbound connections from the Express host and preserve existing database `news_aggregator`.
