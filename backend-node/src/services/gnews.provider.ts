import {
  Article,
  GNEWS_CATEGORY_MAP,
  GNewsRawArticle,
  NewsCategory,
} from "../models/news.model";
import { AppError } from "../utils/AppError";
import {
  deduplicateArticles,
  normalizeGNewsArticle,
} from "../utils/articleNormalization";
import { ArticleCache, articleCache as defaultArticleCache } from "./articleCache.service";

export const GNEWS_BASE_URL = "https://gnews.io/api/v4";
export const FEED_CACHE_TTL_MS = 60_000;
export const GNEWS_REQUEST_SPACING_MS = 1150;
export const GNEWS_TIMEOUT_MS = 10_000;
export const MAX_FEED_CACHE_ENTRIES = 200;

export interface FetchTopHeadlinesInput {
  category: NewsCategory;
  page: number;
  limit: number;
  apiKey: string;
}

export interface GNewsFetchResult {
  articles: Article[];
  totalResults: number;
}

export interface GNewsProviderDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  articleCache?: ArticleCache;
  feedCacheTtlMs?: number;
  requestSpacingMs?: number;
  maxFeedCacheEntries?: number;
}

interface CachedFeedEntry {
  cachedAtMs: number;
  articles: Article[];
  totalResults: number;
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function buildCacheKey(
  endpoint: string,
  categoryLabel: string,
  params: Record<string, string>
): string {
  const safePairs = Object.entries(params)
    .filter(([key]) => key.toLowerCase() !== "apikey")
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join("&");

  return `gnews:${endpoint}:${categoryLabel}:${safePairs}`;
}

export interface GNewsProvider {
  fetchTopHeadlines(input: FetchTopHeadlinesInput): Promise<GNewsFetchResult>;
  clearCache(): void;
  getFeedCacheSize(): number;
}

export function createGNewsProvider(deps?: GNewsProviderDeps): GNewsProvider {
  const nowImpl = deps?.now ?? (() => Date.now());
  const sleepImpl = deps?.sleep ?? defaultSleep;
  const fetchImpl = deps?.fetchFn ?? fetch;
  const targetArticleCache = deps?.articleCache ?? defaultArticleCache;
  const cacheTtlMs = deps?.feedCacheTtlMs ?? FEED_CACHE_TTL_MS;
  const spacingMs = deps?.requestSpacingMs ?? GNEWS_REQUEST_SPACING_MS;
  const maxCacheEntries = deps?.maxFeedCacheEntries ?? MAX_FEED_CACHE_ENTRIES;

  const feedCache = new Map<string, CachedFeedEntry>();
  let lastRequestAtMs = 0;
  let mutexQueue: Promise<void> = Promise.resolve();

  function pruneExpiredEntries(currentMs: number): void {
    for (const [key, entry] of feedCache.entries()) {
      if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
        feedCache.delete(key);
      }
    }
  }

  function getValidCacheEntry(
    cacheKey: string,
    currentMs: number
  ): GNewsFetchResult | null {
    const entry = feedCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
      feedCache.delete(cacheKey);
      return null;
    }
    return {
      articles: [...entry.articles],
      totalResults: entry.totalResults,
    };
  }

  function storeCacheEntry(
    cacheKey: string,
    currentMs: number,
    articles: Article[],
    totalResults: number
  ): void {
    pruneExpiredEntries(currentMs);
    if (feedCache.has(cacheKey)) {
      feedCache.delete(cacheKey);
    }
    feedCache.set(cacheKey, {
      cachedAtMs: currentMs,
      articles: [...articles],
      totalResults,
    });

    while (feedCache.size > maxCacheEntries) {
      const oldestKey = feedCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      feedCache.delete(oldestKey);
    }
  }

  async function withRequestLock<T>(work: () => Promise<T>): Promise<T> {
    let release!: () => void;
    const prev = mutexQueue;
    mutexQueue = new Promise<void>((resolve) => {
      release = resolve;
    });

    await prev;
    try {
      return await work();
    } finally {
      release();
    }
  }

  async function fetchGNewsEndpoint(
    endpoint: string,
    params: Record<string, string>,
    categoryLabel: string
  ): Promise<GNewsFetchResult> {
    const cacheKey = buildCacheKey(endpoint, categoryLabel, params);

    // Fast path: return valid cached response immediately without lock or spacing delay.
    const immediateHit = getValidCacheEntry(cacheKey, nowImpl());
    if (immediateHit) {
      return immediateHit;
    }

    return withRequestLock(async () => {
      // Double-check cache after acquiring mutex so duplicate concurrent misses coalesce cleanly.
      const lockedHit = getValidCacheEntry(cacheKey, nowImpl());
      if (lockedHit) {
        return lockedHit;
      }

      const beforeSpacingMs = nowImpl();
      const elapsedMs = beforeSpacingMs - lastRequestAtMs;
      if (lastRequestAtMs > 0 && elapsedMs < spacingMs) {
        await sleepImpl(spacingMs - elapsedMs);
      }

      const url = new URL(`${GNEWS_BASE_URL}/${endpoint}`);
      for (const [k, v] of Object.entries(params)) {
        url.searchParams.set(k, v);
      }

      let upstream: Response;
      try {
        lastRequestAtMs = nowImpl();
        upstream = await fetchImpl(url.toString(), {
          method: "GET",
          headers: {
            Accept: "application/json",
          },
          signal: AbortSignal.timeout(GNEWS_TIMEOUT_MS),
        });
      } catch {
        throw new AppError(
          "Unable to reach GNews service. Please try again shortly.",
          502
        );
      }

      if (upstream.status === 401 || upstream.status === 403) {
        throw new AppError(
          "GNews API authentication failed or quota exceeded.",
          502
        );
      }
      if (upstream.status === 429) {
        throw new AppError(
          "GNews API rate limit reached. Please wait and retry.",
          502
        );
      }
      if (upstream.status >= 400) {
        throw new AppError(`GNews API returned status ${upstream.status}.`, 502);
      }

      let payload: { articles?: unknown; totalArticles?: unknown };
      try {
        payload = (await upstream.json()) as {
          articles?: unknown;
          totalArticles?: unknown;
        };
      } catch {
        throw new AppError("GNews API returned an invalid response.", 502);
      }

      const rawArticles = Array.isArray(payload?.articles)
        ? payload.articles
        : [];
      const normalizedAt = new Date(nowImpl());
      const normalized: Article[] = [];

      for (const item of rawArticles) {
        if (item && typeof item === "object" && !Array.isArray(item)) {
          const art = normalizeGNewsArticle(
            item as GNewsRawArticle,
            categoryLabel,
            normalizedAt
          );
          if (art) {
            normalized.push(art);
          }
        }
      }

      const deduped = deduplicateArticles(normalized);
      targetArticleCache.putMany(deduped);

      const rawTotal = Number(payload?.totalArticles);
      const totalResults =
        Number.isFinite(rawTotal) && rawTotal > 0
          ? Math.trunc(rawTotal)
          : deduped.length;

      storeCacheEntry(cacheKey, nowImpl(), deduped, totalResults);

      return {
        articles: deduped,
        totalResults,
      };
    });
  }

  return {
    async fetchTopHeadlines(
      input: FetchTopHeadlinesInput
    ): Promise<GNewsFetchResult> {
      const params: Record<string, string> = {
        category: GNEWS_CATEGORY_MAP[input.category],
        lang: "en",
        max: String(input.limit),
        page: String(input.page),
        apikey: input.apiKey,
      };
      return fetchGNewsEndpoint("top-headlines", params, input.category);
    },

    clearCache(): void {
      feedCache.clear();
      lastRequestAtMs = 0;
    },

    getFeedCacheSize(): number {
      return feedCache.size;
    },
  };
}

export const defaultGNewsProvider = createGNewsProvider();
