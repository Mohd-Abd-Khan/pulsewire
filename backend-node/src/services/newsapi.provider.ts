import {
  Article,
  NEWSAPI_CATEGORY_MAP,
  NewsApiRawArticle,
  NewsCategory,
} from "../models/news.model";
import { AppError } from "../utils/AppError";
import {
  deduplicateArticles,
  normalizeNewsApiArticle,
} from "../utils/articleNormalization";
import {
  ArticleCache,
  articleCache as defaultArticleCache,
} from "./articleCache.service";

export const NEWSAPI_BASE_URL = "https://newsapi.org/v2";
export const NEWSAPI_TIMEOUT_MS = 10_000;
export const NEWSAPI_MAX_PAGE_SIZE = 100;
export const NEWSAPI_RATE_LIMIT_COOLDOWN_MS = 5_000;

export interface FetchNewsApiTopHeadlinesInput {
  category: NewsCategory;
  page: number;
  limit: number;
  apiKey: string;
  country?: string;
}

export interface NewsApiFetchResult {
  articles: Article[];
  totalResults: number;
  country: string;
}

export interface NewsApiProviderDeps {
  fetchFn?: typeof fetch;
  now?: () => number;
  articleCache?: ArticleCache;
  defaultCountry?: string;
  rateLimitCooldownMs?: number;
}

export interface NewsApiProvider {
  fetchTopHeadlines(
    input: FetchNewsApiTopHeadlinesInput
  ): Promise<NewsApiFetchResult>;
  resetProtectionState(): void;
}

/**
 * NewsAPI v2 provider with in-flight request coalescing and 429 cooldown protection
 * without adding unnecessary delays to distinct concurrent requests.
 */
export function createNewsApiProvider(
  deps?: NewsApiProviderDeps
): NewsApiProvider {
  const fetchImpl = deps?.fetchFn ?? fetch;
  const nowImpl = deps?.now ?? (() => Date.now());
  const targetArticleCache = deps?.articleCache ?? defaultArticleCache;
  const defaultCountry = (deps?.defaultCountry ?? "us").toLowerCase();
  const rateLimitCooldownMs =
    deps?.rateLimitCooldownMs ?? NEWSAPI_RATE_LIMIT_COOLDOWN_MS;

  const inFlightRequests = new Map<string, Promise<NewsApiFetchResult>>();
  let rateLimitedUntilMs = 0;

  async function executeFetch(
    input: FetchNewsApiTopHeadlinesInput,
    country: string,
    pageSize: number
  ): Promise<NewsApiFetchResult> {
    const currentMs = nowImpl();
    if (rateLimitedUntilMs > currentMs) {
      throw new AppError(
        "NewsAPI rate limit cooldown active. Please wait and retry.",
        502
      );
    }

    const url = new URL(`${NEWSAPI_BASE_URL}/top-headlines`);
    url.searchParams.set("category", NEWSAPI_CATEGORY_MAP[input.category]);
    url.searchParams.set("country", country);
    url.searchParams.set("pageSize", String(pageSize));
    url.searchParams.set("page", String(input.page));

    let upstream: Response;
    try {
      upstream = await fetchImpl(url.toString(), {
        method: "GET",
        headers: {
          Accept: "application/json",
          "X-Api-Key": input.apiKey,
        },
        signal: AbortSignal.timeout(NEWSAPI_TIMEOUT_MS),
      });
    } catch {
      throw new AppError(
        "Unable to reach NewsAPI service. Please try again shortly.",
        502
      );
    }

    if (upstream.status === 401 || upstream.status === 403) {
      throw new AppError(
        "NewsAPI authentication failed or quota exceeded.",
        502
      );
    }

    if (upstream.status === 429) {
      rateLimitedUntilMs = nowImpl() + rateLimitCooldownMs;
      throw new AppError(
        "NewsAPI rate limit reached. Please wait and retry.",
        502
      );
    }

    if (upstream.status >= 400) {
      throw new AppError(`NewsAPI returned status ${upstream.status}.`, 502);
    }

    let payload: {
      status?: unknown;
      articles?: unknown;
      totalResults?: unknown;
    };
    try {
      payload = (await upstream.json()) as {
        status?: unknown;
        articles?: unknown;
        totalResults?: unknown;
      };
    } catch {
      throw new AppError("NewsAPI returned an invalid response.", 502);
    }

    if (!payload || typeof payload !== "object" || payload.status === "error") {
      throw new AppError("NewsAPI reported an upstream request error.", 502);
    }

    const rawArticles = Array.isArray(payload.articles)
      ? payload.articles
      : [];
    const normalizedAt = new Date(nowImpl());
    const normalized: Article[] = [];

    for (const item of rawArticles) {
      if (item && typeof item === "object" && !Array.isArray(item)) {
        const art = normalizeNewsApiArticle(
          item as NewsApiRawArticle,
          input.category,
          normalizedAt
        );
        if (art) {
          normalized.push(art);
        }
      }
    }

    const deduped = deduplicateArticles(normalized);
    targetArticleCache.putMany(deduped);

    const rawTotal = Number(payload.totalResults);
    const totalResults =
      Number.isFinite(rawTotal) && rawTotal > 0
        ? Math.trunc(rawTotal)
        : deduped.length;

    return {
      articles: deduped,
      totalResults,
      country,
    };
  }

  return {
    async fetchTopHeadlines(
      input: FetchNewsApiTopHeadlinesInput
    ): Promise<NewsApiFetchResult> {
      const country = (input.country ?? defaultCountry).trim().toLowerCase();
      const clampedPageSize = Math.min(
        Math.max(1, Math.trunc(input.limit)),
        NEWSAPI_MAX_PAGE_SIZE
      );
      const coalescingKey = `newsapi:${input.category}:${country}:${clampedPageSize}:${input.page}`;

      const existingInFlight = inFlightRequests.get(coalescingKey);
      if (existingInFlight) {
        return existingInFlight;
      }

      const promise = executeFetch(input, country, clampedPageSize).finally(
        () => {
          inFlightRequests.delete(coalescingKey);
        }
      );
      inFlightRequests.set(coalescingKey, promise);
      return promise;
    },

    resetProtectionState(): void {
      rateLimitedUntilMs = 0;
      inFlightRequests.clear();
    },
  };
}

export const defaultNewsApiProvider = createNewsApiProvider();
