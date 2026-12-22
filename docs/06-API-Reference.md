# API Reference

All browser traffic targets the **Express Backend** (`/api/*`). The **Python AI Service** exposes internal endpoints (`/internal/*`) accessible only to Express via `X-Internal-Secret`.

Unless noted otherwise, Express error responses follow:

```json
{
  "status": "error",
  "statusCode": 400,
  "detail": "Human-readable error message"
}
```

---

## Part A — Express Public & Authenticated APIs (`backend-node/`)

### 1. Health

#### `GET /api/health`
- **Auth:** Public
- **Response (`200`):**
  ```json
  {
    "status": "ok",
    "service": "pulsewire-express-backend",
    "environment": "development",
    "database": { "status": "connected", "database": "news_aggregator" },
    "newsProvider": { "status": "configured", "provider": "combined" },
    "aiService": { "status": "ok", "configured": true, "reachable": true },
    "timestamp": "2026-12-22T12:00:00.000Z"
  }
  ```

---

### 2. Authentication (`/api/auth`)

All auth mutation/start endpoints enforce `express-rate-limit` (`429` on limit exceeded).

| Method | Route | Auth / Rate Limit | Request Body / Query | Success Response | Errors |
|---|---|---|---|---|---|
| `POST` | `/api/auth/signup` | Public (`5 / 15m`) | `.strict()` JSON: `{ name, email, password }` | `201`: `{ message, requiresVerification: true, email, otpExpiresInSeconds, resendCooldownSeconds }` | `400` validation, `409` verified email exists, `429` cooldown/rate limit, `503` DB/Brevo unavailable |
| `POST` | `/api/auth/verify-email` | Public (`10 / 15m`) | `.strict()` JSON: `{ email, otp }` (`6` digits) | `200` + `Set-Cookie: pulsewire_refresh`: `{ message, accessToken, expiresIn, user }` | `400` validation/invalid/expired OTP, `429` max attempts/rate limit, `503` DB transaction error |
| `POST` | `/api/auth/resend-otp` | Public (`5 / 15m`) | `.strict()` JSON: `{ email }` | `200`: `{ message, otpExpiresInSeconds, resendCooldownSeconds }` | `400` validation, `429` cooldown/hourly cap/rate limit, `503` Brevo/DB unavailable |
| `POST` | `/api/auth/login` | Public (`10 / 15m`) | `.strict()` JSON: `{ email, password }` | `200` + `Set-Cookie: pulsewire_refresh`: `{ accessToken, expiresIn, user }` | `400` validation, `401` invalid credentials or Google-only, `403` unverified email, `429` rate limit |
| `POST` | `/api/auth/refresh` | `HttpOnly` Cookie (`30 / 15m`) | Cookie `pulsewire_refresh` (no body) | `200` + rotated `Set-Cookie`: `{ accessToken, expiresIn }` | `401` missing/invalid/expired/reused token (clears cookie), `429` rate limit, `503` tx unavailable |
| `POST` | `/api/auth/logout` | Optional Cookie | Cookie `pulsewire_refresh` | `200` + clears cookie: `{ message: "Logged out successfully." }` | `503` DB error (still clears cookie) |
| `GET` | `/api/auth/google` | Public (`20 / 15m`) | Optional query `?redirectTo=/...` | `302` redirect to Google OAuth + sets `pulsewire_oauth_tx` cookie | `400` invalid redirect, `503` Google OAuth unconfigured |
| `GET` | `/api/auth/google/callback` | TX Cookie (`20 / 15m`) | Query `?code=...&state=...` (or `?error=...`) | `302` to `${FRONTEND_URL}/auth/callback` + sets `pulsewire_refresh` cookie (no tokens in URL) | Redirects to `${FRONTEND_URL}/auth/callback?error=...` on auth failure |
| `GET` | `/api/auth/me` | Bearer JWT | None | `200`: `{ user: PublicUser }` | `401` invalid/missing token, `404` user deleted, `503` DB error |

---

### 3. User Profile & Preferences (`/api/users`)

| Method | Route | Auth | Request Body (`.strict()`) | Success Response | Errors |
|---|---|---|---|---|---|
| `PATCH` | `/api/users/me` | Bearer JWT | At least one of `{ name, avatarUrl }` (`avatarUrl` HTTP(S) or `null`) | `200`: `{ message: "Profile updated.", user: PublicUser }` | `400` immutable/invalid fields, `401` unauthenticated, `404` user deleted, `503` DB error |
| `PATCH` | `/api/users/me/preferences` | Bearer JWT | At least one of `{ preferredCategories, defaultCategory, preferredTopics, theme, summaryLength }` | `200`: `{ message: "Preferences updated.", preferences }` | `400` invalid enum/array/length, `401` unauthenticated, `404` user deleted, `503` DB error |

---

### 4. News, Trending, Related & Recommendations (`/api/news`)

| Method | Route | Auth | Query / Params | Success Response | Errors |
|---|---|---|---|---|---|
| `GET` | `/api/news` | Public | `?category=Tech\|Finance\|Global\|Sports&page=1..50&limit=1..20` (default `Tech`, `1`, `10`) | `200`: `{ articles, page, limit, totalResults, hasMore, category, provider, providers }` | `400` invalid query, `502` all upstream providers failed, `503` no providers configured |
| `GET` | `/api/news/trending` | Public | `?window=24h\|7d&category=all\|Tech\|Finance\|Global\|Sports&limit=1..20` (defaults `24h`, `all`, `8`) | `200`: `{ topics, window, category, limit, totalTopics, articlesAnalyzed, deduplicatedArticlesCount, generatedAt, cacheHit, dataSource, providers, windowCoverage }` | `400` invalid window/category/limit, `502` providers failed & cache empty, `503` unconfigured |
| `GET` | `/api/news/recommendations` | Bearer JWT | `?limit=1..20` (default `10`) | `200`: `{ recommendations: [{ article, score, explanation, matchedSignals }], totalResults, limit, mode, excludedCount, candidatesEvaluated, generatedAt, weights }` | `400` invalid limit, `401` unauthenticated, `502` feed failure when cache cold |
| `GET` | `/api/news/:id/related` | Public | Param `:id` (`1..256` non-whitespace); query `?limit=1..12` (default `5`) | `200`: `{ articleId, relatedArticles: [{ article, similarityScore, matchedSnippet }], totalResults, minSimilarityApplied, embeddingReused }` | `400` invalid ID/limit, `404` source not in cache/Chroma, `503` AI service unavailable |
| `GET` | `/api/news/:id` | Public | Param `:id` (`1..256` non-whitespace) | `200`: Normalized `Article` JSON | `400` invalid ID, `404` not found in cache, persisted records, or Chroma |

---

### 5. Bookmarks & Reading History (`/api/bookmarks`, `/api/history`)

All endpoints require Bearer JWT (`401` if unauthenticated) and scope strictly to `req.user.id`. Rejects unexpected fields (such as client `userId`) with `400`.

| Method | Route | Request Params / Body | Success Response | Errors |
|---|---|---|---|---|---|
| `GET` | `/api/bookmarks` | Query `?limit=1..200` (default `50`) | `200`: `{ bookmarks: SavedArticleRecord[], count, userId }` | `400` invalid limit, `401`, `503` DB error |
| `POST` | `/api/bookmarks` | `.strict()` JSON: `{ articleId, article? }` | `200`: `{ message, alreadyExists, bookmark }` | `400` invalid payload, `401`, `404` article unverifiable, `503` DB error |
| `DELETE` | `/api/bookmarks/:id` | Param `:id` | `200`: `{ message: "Bookmark removed.", articleId }` | `400` invalid ID, `401`, `404` bookmark not found, `503` DB error |
| `GET` | `/api/history` | Query `?limit=1..200` (default `50`) | `200`: `{ history: HistoryRecord[], count, userId }` | `400` invalid limit, `401`, `503` DB error |
| `POST` | `/api/history` | `.strict()` JSON: `{ articleId, article? }` | `200`: `{ message: "Added to reading history.", entry }` | `400` invalid payload, `401`, `404` article unverifiable, `503` DB error |

---

### 6. AI & RAG Endpoints (`/api/ai`)

All `/api/ai/*` endpoints require Bearer JWT (`requireAuth`). `ask-article`, `discover`, and `summarize` also apply `aiRateLimiter` (`429`, keyed by `user:<id>`).

| Method | Route | Request Body (`.strict()`) | Success Response | Errors |
|---|---|---|---|---|---|
| `GET` | `/api/ai/health` | None | `200`: `{ status: "ok"\|"unavailable"\|"unconfigured", configured, reachable, aiService?, detail?, timestamp }` | `401` unauthenticated |
| `POST` | `/api/ai/ask-article` | `{ articleId, question (2..500), topK? (1..10) }` | `200`: `{ articleId, question, answer, grounded, insufficientEvidence, mode, retrievalMode, citations, hasFullContent, limitations, disclaimer, evaluation }` | `400`, `401`, `404` article not found server-side, `429` rate limit, `502`/`503`/`504` upstream AI failure |
| `POST` | `/api/ai/discover` | `{ query (2..500), category?, page? (1..20), limit? (1..20) }` | `200`: `{ query, answer, explanation, interpretedCategory, extractedKeywords, searchQueryUsed, articles, citations, insufficientEvidence, totalResults, provider, mode, evaluation }` | `400`, `401`, `429` rate limit, `502`/`503`/`504` upstream AI failure |
| `POST` | `/api/ai/summarize` | `{ articleId, summaryLength?: "short"\|"medium"\|"detailed" }` | `200`: `{ articleId, bullets, summary, summaryLength, mode, isFallback, hasFullContent, limitations, disclaimer, citations, evaluation }` | `400`, `401`, `404` article not found server-side, `429` rate limit, `503`/`504` if AI service unreachable |

---

## Part B — Internal Python AI Service APIs (`ai-service/`)

All `/internal/*` routes reject missing/invalid `X-Internal-Secret` headers (`401`) or unconfigured service secrets (`503`). Schemas enforce `ConfigDict(extra="forbid")` and `is_safe_public_http_url()` SSRF checks on `ArticleInput.url`.

| Method | Route | Auth | Request Model | Response Model | Errors |
|---|---|---|---|---|---|
| `GET` | `/health` | Public (internal network) | None | `HealthResponse`: `{ status: "ok"\|"degraded", service, version, embeddingModel, geminiModel, geminiConfigured, internalSecretConfigured, chromaReady, indexedChunksCount, indexedArticlesCount, timestamp }` | — |
| `POST` | `/internal/articles/ingest` | `X-Internal-Secret` | `IngestArticlesRequest`: `{ articles (1..50), replaceExisting }` | `IngestArticlesResponse`: `{ indexedCount, updatedCount, unchangedCount, skippedCount, chunksWritten, articleIds, skippedReasons }` | `400` batch limit exceeded, `401`/`503` secret, `422` schema |
| `GET` | `/internal/articles/{article_id}` | `X-Internal-Secret` | Path `article_id` (`1..256`) | `ArticleInput` | `400` invalid ID, `401`/`503` secret, `404` not found |
| `DELETE` | `/internal/articles/{article_id}` | `X-Internal-Secret` | Path `article_id` (`1..256`) | `DeleteArticleResponse`: `{ articleId, deletedChunks, deleted }` | `400` invalid ID, `401`/`503` secret |
| `POST` | `/internal/ai/ask-article` | `X-Internal-Secret` | `AskArticleRequest`: `{ article, question, topK (1..10) }` | `AskArticleResponse` | `401`, `422`, `429` Gemini limit, `502` Gemini invalid, `503` Gemini unconfigured, `504` timeout |
| `POST` | `/internal/ai/discover` | `X-Internal-Secret` | `DiscoverRequest`: `{ query, category?, page, limit, seedArticles }` | `DiscoverResponse` | `401`, `422`, `429`/`502`/`503`/`504` Gemini mapped errors |
| `POST` | `/internal/ai/summarize` | `X-Internal-Secret` | `SummarizeRequest`: `{ article, summaryLength }` | `SummarizeResponse` (returns extractive fallback on Gemini error) | `401`, `422` schema |
| `POST` | `/internal/intelligence/related` | `X-Internal-Secret` | `RelatedArticlesRequest`: `{ articleId, article?, limit (1..12), minSimilarity? }` | `RelatedArticlesResponse`: `{ sourceArticleId, sourceFound, relatedArticles, totalResults, embeddingReused, minSimilarityApplied }` | `401`, `422`, `503` vector store/embedding failure |
