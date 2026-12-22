# Testing & Security

---

## 1. Automated Test Suites & Type Checking

All three active services have independent automated suites (**235 automated tests total** — **Frontend: 29**, **Node.js backend: 187**, **Python AI service: 19**) verified using mocked external providers, databases, and test doubles. These are automated unit/integration test results, **not** live production integration tests:

| Service | Commands | Verified Scope & Results | Mocking / Test Isolation |
|---|---|---|---|
| **Frontend (`frontend/`)** | `npm run typecheck`<br>`npm test` | `tsc --noEmit` (exit 0)<br>Vitest: **6 files, 29 tests passed** | `jsdom` + mocked `fetch`; covers auth client refresh single-flight, login/signup/OTP/OAuth callback/protected routes, bookmarks/history, AI flows, Similar News, Trending, and Recommendations |
| **Express (`backend-node/`)** | `npm run typecheck`<br>`npm test` | `tsc --noEmit` (exit 0)<br>Jest: **30 suites, 187 tests passed** | Mocked MongoDB client/collections/sessions, mocked upstream HTTP (`Brevo`, `GNews`, `NewsAPI`, `aiClient`), Supertest HTTP assertions across all routes, middleware, and hardening checks |
| **AI Service (`ai-service/`)** | `.\.venv\Scripts\python.exe -m mypy app`<br>`.\.venv\Scripts\python.exe -m pytest -q` | `mypy app`: **22 files, 0 issues**<br>Pytest: **19 tests passed** | `DeterministicTestEmbeddings` and `FakeGeminiService` test doubles + isolated ChromaDB persistence tests |

### Live Integration & Evaluation Status
- **Live Verified Previously:**
  - MongoDB Atlas connectivity and startup index checks.
  - Combined `GNews + NewsAPI` news feed retrieval.
  - End-to-end `Frontend -> Express -> FastAPI -> ChromaDB -> SentenceTransformer (all-MiniLM-L6-v2) -> Gemini (gemini-3.5-flash-lite)` AI + Similar News flow.
  - 30-query RAG evaluation ([ai-service/eval/rag_eval.py](../ai-service/eval/rag_eval.py), results recorded in [rag_eval_results.json](../ai-service/eval/rag_eval_results.json)): `20/20` answerable grounded queries with citations, `10/10` refusal/prompt-injection blocks (`954.5 ms` median latency).
- **Pending Live External E2E Verification:**
  - Real user mailbox delivery and confirmation of a live Brevo signup OTP.
  - Interactive Chrome browser consent completion for Google OAuth (automated Chrome DevTools attachment failed in sandbox environment; backend `302` initiation and Supertest callback/token handoff suites pass).

---

## 2. Security Controls Implemented

### Authentication & Session Security (`backend-node/`)
- **In-Memory Access Tokens:** Frontend stores JWTs only in JavaScript memory (`client.ts`) and uses single-flight refresh coalescing.
- **Hashed Refresh Tokens & Reuse Detection:** Refresh tokens are stored in MongoDB solely as SHA-256 hashes; rotation executes inside MongoDB transactions and revokes the entire `familyId` on reuse detection.
- **Password & OTP Hardening:** `bcryptjs` (cost 12) passwords; HMAC-SHA256 hashed 6-digit OTPs (`5m` TTL, `5` attempts, `60s` cooldown, `5/hr` cap, atomic reservation rollback on Brevo failure).
- **Google OIDC:** Authorization Code + PKCE `S256` + cryptographic `state`/`nonce` inside a signed `5m` `HttpOnly` cookie; full ID-token claim verification and `email_verified === true` check.

### Express Edge, Validation & Rate Limiting
- **HTTP Hardening ([app.ts](../backend-node/src/app.ts)):** `helmet` (`default-src 'none'`, `frame-ancestors 'none'`, `Referrer-Policy: no-referrer`, `Cross-Origin-Resource-Policy: same-site`, production HSTS), `x-powered-by` disabled, explicit `CORS_ORIGIN` allowlist with `credentials: true`, `100kb` JSON body limit, `TRUST_PROXY` support.
- **Strict Zod Validation:** All request validators (`auth`, `users`, `userData`, `news`, `ai`) enforce `.strict()` schemas rejecting unexpected fields (such as spoofed `userId`, `isEmailVerified`, or `passwordHash`).
- **Rate Limiting:** Dedicated `express-rate-limit` windows on `/signup` (5/15m), `/resend-otp` (5/15m), `/verify-email` (10/15m), `/login` (10/15m), `/refresh` (30/15m), `/google` & `/google/callback` (20/15m), plus per-user AI rate limiting (`AI_RATE_LIMIT_MAX_REQUESTS` per `AI_RATE_LIMIT_WINDOW_MS`).

### AI, SSRF & User-Data Isolation
- **Internal Service Auth:** `ai-service/` protects all `/internal/*` routes via constant-time `hmac.compare_digest` verification of `X-Internal-Secret`.
- **Trusted Article Resolution:** `resolveServerSideArticle()` prevents clients from injecting arbitrary article text into `/api/ai/ask-article` or `/api/ai/summarize`.
- **Prompt-Injection Fencing & Similarity Cutoffs:** Delimiter escaping (`neutralize_prompt_delimiters`), system/data XML boundaries, injection heuristic tracking, and cosine relevance floors (`>= 0.25` Discover, `>= 0.35` Similar News).
- **SSRF Protection:** `is_safe_public_http_url()` blocks non-HTTP(S) schemes, `localhost`, `.local`, metadata hosts, dotless hostnames, and private/loopback/link-local/reserved IP ranges.
- **Strict User Data Isolation:** Bookmarks, history, profile, preferences, and recommendations derive identity solely from verified `req.user.id` and query MongoDB with `{ userId: req.user.id }`.

---

## 3. Known Security & Reliability Limitations

- **In-Memory Rate-Limit Store:** `express-rate-limit` currently supports only process-local `memory` storage (`RATE_LIMIT_STORE=memory`); multi-instance production deployments will need a shared Redis store adapter wired into `RateLimitStoreFactory`.
- **Volatile Feed & Article Cache:** `ArticleCache` (`max 1000`) and feed/trending caches live in Express memory; after an Express restart, unbookmarked feed articles rely on persistent ChromaDB recovery (`GET /internal/articles/{id}`) or re-fetching a feed.
- **Cross-Site Cookie Considerations:** Enabling `COOKIE_CROSS_SITE=true` across separate Vercel/Render domains switches `pulsewire_refresh` to `SameSite=None; Secure`; ensure dedicated CSRF protections or same-origin `/api` rewrites are evaluated before cross-site production use.
- **Partial Dark Mode UI Coverage:** `theme.ts` toggles `document.documentElement.classList` (`dark`), and core shells (`App.tsx`, `Header.tsx`, `DiscoveryChat.tsx`, `TrendingView.tsx`, `ProfilePreferencesView.tsx`) include `dark:` utility styles, while several secondary views (`ReadingModal.tsx`, `ArticleCard.tsx`, `SavedView.tsx`, `SimilarNewsSection.tsx`) retain light-mode styling and `theme.ts` does not listen live for OS `prefers-color-scheme` changes.
