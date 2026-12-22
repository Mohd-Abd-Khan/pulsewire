# News Aggregation & Intelligence

PulseWire 2.0 combines dual-provider live news ingestion with semantic Similar News detection, deterministic Trending Topics, and personalized user recommendations.

---

## 1. Multi-Source News Aggregation

Implemented in [gnews.provider.ts](../backend-node/src/services/gnews.provider.ts), [newsapi.provider.ts](../backend-node/src/services/newsapi.provider.ts), [news.service.ts](../backend-node/src/services/news.service.ts), and [articleNormalization.ts](../backend-node/src/utils/articleNormalization.ts).

### Supported Categories & Provider Mapping

| PulseWire Category | GNews Topic | NewsAPI Category | Notes |
|---|---|---|---|
| `Tech` | `technology` | `technology` | Accepted aliases: `tech`, `technology` |
| `Finance` | `business` | `business` | Accepted aliases: `finance`, `business` |
| `Global` | `world` | `general` | NewsAPI `general` is scoped by `NEWSAPI_COUNTRY` (`us` default) |
| `Sports` | `sports` | `sports` | Accepted aliases: `sports`, `sport` |

### Concurrency, Deduplication & Caching
- **Provider Execution:** When both `GNEWS_API_KEY` and `NEWS_API_KEY` are set, `news.service.ts` fetches both via `Promise.allSettled`. If one fails, the healthy provider still serves results (`providers.<name>.status = "failed"`). If both fail, Express returns `502` (or `503` if neither key is configured).
- **Rate Protection:**
  - `gnews.provider.ts`: Enforces a mutex-serialized **`1150ms`** minimum spacing between outbound requests, `10s` timeout, and a 60s raw feed cache (max `200` entries).
  - `newsapi.provider.ts`: Coalesces identical concurrent in-flight requests, enforces a `10s` timeout, and applies a **`5000ms`** cooldown after upstream `429` responses.
- **Deterministic IDs & Normalization:**
  - Stable ID algorithm: `sha256(url.trim().toLowerCase()).slice(0, 16)` (fallback `title|source` if URL missing).
  - Strips `[+N chars]` truncation markers, rejects NewsAPI `[Removed]` items and non-HTTP(S) URLs, computes `hasFullContent`, removes duplicate IDs and lowercase titles, and sorts newest-first.
- **Pagination & Caches:**
  - Fetches an over-fetch window (`page * limit`) from providers, merges and deduplicates before slicing `[startIndex, endIndex)` so pages stay filled without duplicate IDs across adjacent cached windows.
  - Combined feed responses are cached in `combinedFeedCache` for **60 seconds** (only when all configured providers succeed). Normalized articles are stored in `ArticleCache` (bounded FIFO/LRU, max `1000` items) and synced asynchronously to ChromaDB.

---

## 2. Semantic Similar News Detection

Implemented across [intelligence.py](../ai-service/app/services/intelligence.py), [vector_store.py](../ai-service/app/services/vector_store.py), `news.service.ts`, and [SimilarNewsSection.tsx](../frontend/src/components/SimilarNewsSection.tsx).

- **Public Endpoint:** `GET /api/news/:id/related?limit=5` (range `1..12`). Cached in Express (`relatedCache`, 60s TTL) and per-session in React (`MAX_CACHE_ENTRIES = 40`).
- **Embedding Reuse:** `ChromaVectorRepository.get_article_embedding(article_id)` averages and L2-normalizes stored chunk vectors from ChromaDB (`embeddingReused = true`), avoiding SentenceTransformer re-inference for indexed articles. If not yet indexed, Python falls back to embedding the Express-supplied cached article text (or returns `sourceFound: false` -> `404` if neither exists).
- **Filtering & Ranking:**
  - Over-fetches up to `min(96, max(limit * 6, 20))` cosine neighbors above `related_min_similarity` (`0.35` default).
  - Excludes the source article itself by explicit `articleId`, canonical URL hash, normalized URL, and normalized title, and deduplicates cross-provider syndications.
  - Ranks candidates by `(similarityScore, publishedAt)` descending.

---

## 3. Trending Topics

Implemented in [trendingTopics.service.ts](../backend-node/src/services/trendingTopics.service.ts), `news.service.ts`, and [TrendingView.tsx](../frontend/src/components/TrendingView.tsx).

- **Public Endpoint:** `GET /api/news/trending?window=24h|7d&category=all|Tech|Finance|Global|Sports&limit=8` (`limit` `1..20`).
- **Data Assembly & Coalescing:** Deduplicates concurrent requests via `inFlightTrending`, caches full results for **120 seconds** (`trendingCache`), and combines live/cached category feeds with recent in-window `ArticleCache` items (capped at `MAX_TRENDING_ARTICLES_PROCESSED = 160`, falling back to cache if upstream fails).
- **Deterministic Topic Extraction (Zero LLM Calls):**
  - Strips HTML, truncation markers, and publisher headline suffixes (`" - Reuters"`, `" | CNBC"`).
  - Extracts multi-word capitalized entities and clause-bounded `1..3`-grams while filtering journalistic stopwords and preserving domain acronyms (`AI`, `EV`, `F1`, `5G`, `6G`, `UK`, `US`, `EU`, `UN`).
  - **Qualification Gate:** Requires `articleCount >= 2`, at least `1` headline match, and **`distinctSourceCount >= 2`** verified publishers so single-source repetition does not surface as trending.
  - **Overlap Clustering:** Subsumes redundant overlapping sub-phrases sharing `>= 0.75` article overlap (`jaccard >= 0.75` or `containment >= 0.75` with substring match).
- **Transparent Scoring Formula (`(0, 100]`):**
  - `rawWeighted = 0.32 * volumeScore + 0.28 * sourceDiversity + 0.25 * recencyScore + 0.15 * temporalSpread`
  - `volumeScore = 1 - exp(-articleCount / 4)`
  - `sourceDiversity = 1 - exp(-distinctSourceCount / 3)`
  - `recencyScore = 0.6 * maxDecay + 0.4 * meanDecay` (exponential decay with `12h` half-life for `24h`, `48h` half-life for `7d`)
  - `temporalSpread = occupiedBuckets.size / min(6, max(2, articleCount))` (mathematically bounded in `[0, 1]`)
  - Scaled by `categoryRelevance` and `specificityMultiplier` (multi-word/proper entity + title ratio), then multiplied by `100`.

---

## 4. Personalized Recommendations ("For You")

Implemented in [recommendations.service.ts](../backend-node/src/services/recommendations.service.ts) and [RecommendationsView.tsx](../frontend/src/components/RecommendationsView.tsx).

- **Protected Endpoint:** `GET /api/news/recommendations?limit=10` (`limit` `1..20`, requires Bearer JWT).
- **User-Scoped Signals & Weights (`RECOMMENDATION_WEIGHTS`):**
  1. **Explicit Preferences (`0.40`)**: Category match against `preferredCategories` / `defaultCategory`, blended (`0.65 / 0.35`) with `preferredTopics` keyword overlap when topics are configured.
  2. **Bookmark Affinity (`0.30`)**: Category share (`0.60`) + title/description keyword overlap (`0.40`) across the user's last `50` bookmarks in MongoDB.
  3. **Reading History Affinity (`0.20`)**: Exponentially time-decayed category share (`72h` half-life on `viewedAt`, weight `0.65`) + keyword overlap (`0.35`) across the user's last `50` history entries.
  4. **Candidate Recency (`0.10`)**: `0.5^(ageHours / 24)` decay (`0.25` fallback if timestamp missing).
- **Modes & Safety:**
  - `personalized`: User has bookmarks and/or reading history plus preferences.
  - `preferences_fallback`: Explicit preferences only (no bookmarks/history yet).
  - `general_fallback`: Cold-start user ranked purely by recency.
  - Strictly excludes already bookmarked or recently read articles (matching ID, canonicalized URL without tracking params, or normalized title) and returns truthful per-item `explanation` strings derived solely from matched signals.

---

## Known Data & Coverage Limitations

- **Truncated Feed Previews:** Free-tier GNews and NewsAPI responses truncate article bodies (`[+N chars]`), which limits deep keyword richness and full-body display unless opened at the publisher URL.
- **Partial `7d` Historical Coverage:** Upstream `/top-headlines` endpoints focus on recent/breaking news and `ArticleCache` is process-volatile; `GET /api/news/trending` explicitly reports `windowCoverage.isPartialCoverage` and a `notice` when `window=7d` spans `< 48` hours.
- **NewsAPI Country Scope:** `Global` maps to NewsAPI's `general` category filtered by `NEWSAPI_COUNTRY` (`us` default), which reflects national top headlines rather than global wire coverage (annotated in `providers.newsapi.note`).
- **Live Pagination Drift:** Merging live external APIs across pages cannot guarantee strict cross-page stability once cached pages expire after 60s.
