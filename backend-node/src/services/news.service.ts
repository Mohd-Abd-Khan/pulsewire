import type { Db } from "mongodb";
import {
  EnvConfig,
  GNewsEnvConfig,
  loadEnvConfig,
  NewsApiEnvConfig,
  validateGNewsConfig,
  validateNewsApiConfig,
} from "../config/env";
import type {
  AggregatedProviderLabel,
  Article,
  NewsCategory,
  NewsProviderName,
  PaginatedNewsResponse,
  ProviderFetchMetadata,
} from "../models/news.model";
import { AppError } from "../utils/AppError";
import {
  deduplicateArticles,
  sortArticlesNewestFirst,
} from "../utils/articleNormalization";
import {
  AiClient,
  ingestArticlesInBackground,
} from "./aiClient.service";
import {
  ArticleCache,
  articleCache as defaultArticleCache,
} from "./articleCache.service";
import { resolveArticleById, resolveServerSideArticle } from "./articleResolver.service";
import { defaultGNewsProvider, GNewsProvider } from "./gnews.provider";
import {
  defaultNewsApiProvider,
  NEWSAPI_MAX_PAGE_SIZE,
  NewsApiProvider,
} from "./newsapi.provider";

export const COMBINED_FEED_CACHE_TTL_MS = 60_000;
export const MAX_COMBINED_FEED_CACHE_ENTRIES = 200;
export const GNEWS_MAX_PAGE_SIZE = 20;

export interface NewsObservabilityEvent {
  event: "news_aggregation" | "news_provider_degraded";
  category: NewsCategory;
  page: number;
  limit: number;
  provider?: AggregatedProviderLabel;
  providers: Record<NewsProviderName, ProviderFetchMetadata>;
  articleCount?: number;
  cacheHit?: boolean;
  failedProvider?: NewsProviderName;
  errorStatusCode?: number;
}

export interface NewsLogger {
  info(entry: NewsObservabilityEvent): void;
  warn(entry: NewsObservabilityEvent): void;
}

export interface NewsServiceDeps {
  config?: EnvConfig;
  gnewsProvider?: GNewsProvider;
  newsApiProvider?: NewsApiProvider;
  articleCache?: ArticleCache;
  aiClient?: AiClient;
  db?: Db;
  now?: () => number;
  feedCacheTtlMs?: number;
  maxFeedCacheEntries?: number;
  logger?: NewsLogger;
}

export interface GetCategoryNewsFeedInput {
  category: NewsCategory;
  page: number;
  limit: number;
}

interface CachedCombinedEntry {
  cachedAtMs: number;
  response: PaginatedNewsResponse;
}

interface ProviderSuccessResult {
  provider: NewsProviderName;
  articles: Article[];
  totalResults: number;
  fetchedCount: number;
  requestedLimit: number;
  country?: string;
}

function createDefaultLogger(nodeEnv: string): NewsLogger {
  if (nodeEnv === "test") {
    return {
      info: () => undefined,
      warn: () => undefined,
    };
  }
  return {
    info: (entry) => console.info(JSON.stringify(entry)),
    warn: (entry) => console.warn(JSON.stringify(entry)),
  };
}

function tryValidateGNews(config: EnvConfig): GNewsEnvConfig | null {
  try {
    return validateGNewsConfig(config);
  } catch {
    return null;
  }
}

function tryValidateNewsApi(config: EnvConfig): NewsApiEnvConfig | null {
  try {
    return validateNewsApiConfig(config);
  } catch {
    return null;
  }
}

function clonePaginatedResponse(
  res: PaginatedNewsResponse
): PaginatedNewsResponse {
  return {
    ...res,
    articles: [...res.articles],
    providers: res.providers
      ? {
          gnews: { ...res.providers.gnews },
          newsapi: { ...res.providers.newsapi },
        }
      : undefined,
  };
}

export interface NewsService {
  getCategoryNewsFeed(
    input: GetCategoryNewsFeedInput
  ): Promise<PaginatedNewsResponse>;
  getArticleDetail(articleId: string): Promise<Article>;
  clearFeedCache(): void;
  getFeedCacheSize(): number;
}

export function createNewsService(deps?: NewsServiceDeps): NewsService {
  const nowImpl = deps?.now ?? (() => Date.now());
  const cacheTtlMs = deps?.feedCacheTtlMs ?? COMBINED_FEED_CACHE_TTL_MS;
  const maxCacheEntries =
    deps?.maxFeedCacheEntries ?? MAX_COMBINED_FEED_CACHE_ENTRIES;
  const gnewsProvider = deps?.gnewsProvider ?? defaultGNewsProvider;
  const newsApiProvider = deps?.newsApiProvider ?? defaultNewsApiProvider;

  const combinedFeedCache = new Map<string, CachedCombinedEntry>();

  function pruneExpiredCache(currentMs: number): void {
    for (const [key, entry] of combinedFeedCache.entries()) {
      if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
        combinedFeedCache.delete(key);
      }
    }
  }

  function getCachedResponse(
    cacheKey: string,
    currentMs: number
  ): PaginatedNewsResponse | null {
    const entry = combinedFeedCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
      combinedFeedCache.delete(cacheKey);
      return null;
    }
    return clonePaginatedResponse(entry.response);
  }

  function storeCachedResponse(
    cacheKey: string,
    currentMs: number,
    response: PaginatedNewsResponse
  ): void {
    pruneExpiredCache(currentMs);
    if (combinedFeedCache.has(cacheKey)) {
      combinedFeedCache.delete(cacheKey);
    }
    combinedFeedCache.set(cacheKey, {
      cachedAtMs: currentMs,
      response: clonePaginatedResponse(response),
    });

    while (combinedFeedCache.size > maxCacheEntries) {
      const oldestKey = combinedFeedCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      combinedFeedCache.delete(oldestKey);
    }
  }

  return {
    async getCategoryNewsFeed(
      input: GetCategoryNewsFeedInput
    ): Promise<PaginatedNewsResponse> {
      const config = deps?.config ?? loadEnvConfig();
      const logger = deps?.logger ?? createDefaultLogger(config.nodeEnv);
      const gnewsConfig = tryValidateGNews(config);
      const newsApiConfig = tryValidateNewsApi(config);

      if (!gnewsConfig && !newsApiConfig) {
        throw new AppError(
          "No news provider API key is configured. Set GNEWS_API_KEY or NEWS_API_KEY.",
          503
        );
      }

      const modeKey = `${gnewsConfig ? "g" : "-"}${newsApiConfig ? `n:${newsApiConfig.newsApiCountry}` : "-"}`;
      const cacheKey = `feed:${input.category}:${input.page}:${input.limit}:${modeKey}`;

      const cached = getCachedResponse(cacheKey, nowImpl());
      if (cached) {
        logger.info({
          event: "news_aggregation",
          category: input.category,
          page: input.page,
          limit: input.limit,
          provider: cached.provider,
          providers: cached.providers ?? {
            gnews: { status: gnewsConfig ? "ok" : "unconfigured", count: 0 },
            newsapi: { status: newsApiConfig ? "ok" : "unconfigured", count: 0 },
          },
          articleCount: cached.articles.length,
          cacheHit: true,
        });
        return cached;
      }

      // Single-provider GNews fast-path preserves exact legacy Stage 7 pagination & response semantics.
      if (gnewsConfig && !newsApiConfig) {
        const result = await gnewsProvider.fetchTopHeadlines({
          category: input.category,
          page: input.page,
          limit: input.limit,
          apiKey: gnewsConfig.gnewsApiKey,
        });
        const sorted = sortArticlesNewestFirst(result.articles);
        const targetCache = deps?.articleCache ?? defaultArticleCache;
        targetCache.putMany(sorted);
        ingestArticlesInBackground(sorted, {
          config,
          aiClient: deps?.aiClient,
        });
        const hasMore =
          input.page * input.limit < result.totalResults && sorted.length > 0;
        const providers: Record<NewsProviderName, ProviderFetchMetadata> = {
          gnews: { status: "ok", count: sorted.length },
          newsapi: { status: "unconfigured", count: 0 },
        };
        const response: PaginatedNewsResponse = {
          articles: sorted,
          page: input.page,
          limit: input.limit,
          totalResults: result.totalResults,
          hasMore,
          category: input.category,
          provider: "gnews",
          providers,
        };
        storeCachedResponse(cacheKey, nowImpl(), response);
        logger.info({
          event: "news_aggregation",
          category: input.category,
          page: input.page,
          limit: input.limit,
          provider: "gnews",
          providers,
          articleCount: sorted.length,
          cacheHit: false,
        });
        return response;
      }

      // Combined mode or NewsAPI-only mode: bounded over-fetch, merge, deduplicate, sort, then slice.
      const startIndex = (input.page - 1) * input.limit;
      const endIndex = startIndex + input.limit;
      const overfetchBuffer = Math.min(input.limit, 10);
      const targetWindow = endIndex + overfetchBuffer;

      const tasks: Array<Promise<ProviderSuccessResult>> = [];
      const enabledNames: NewsProviderName[] = [];

      if (gnewsConfig) {
        enabledNames.push("gnews");
        const gnewsLimit = Math.min(GNEWS_MAX_PAGE_SIZE, targetWindow);
        tasks.push(
          gnewsProvider
            .fetchTopHeadlines({
              category: input.category,
              page: 1,
              limit: gnewsLimit,
              apiKey: gnewsConfig.gnewsApiKey,
            })
            .then((res) => ({
              provider: "gnews" as const,
              articles: res.articles,
              totalResults: res.totalResults,
              fetchedCount: res.articles.length,
              requestedLimit: gnewsLimit,
            }))
        );
      }

      if (newsApiConfig) {
        enabledNames.push("newsapi");
        const newsApiLimit = Math.min(NEWSAPI_MAX_PAGE_SIZE, targetWindow);
        tasks.push(
          newsApiProvider
            .fetchTopHeadlines({
              category: input.category,
              page: 1,
              limit: newsApiLimit,
              apiKey: newsApiConfig.newsApiKey,
              country: newsApiConfig.newsApiCountry,
            })
            .then((res) => ({
              provider: "newsapi" as const,
              articles: res.articles,
              totalResults: res.totalResults,
              fetchedCount: res.articles.length,
              requestedLimit: newsApiLimit,
              country: res.country,
            }))
        );
      }

      const settled = await Promise.allSettled(tasks);
      const successes: ProviderSuccessResult[] = [];
      const providers: Record<NewsProviderName, ProviderFetchMetadata> = {
        gnews: { status: gnewsConfig ? "failed" : "unconfigured", count: 0 },
        newsapi: {
          status: newsApiConfig ? "failed" : "unconfigured",
          count: 0,
        },
      };

      let firstFailureError: unknown = null;
      let failedProviderName: NewsProviderName | undefined;

      settled.forEach((outcome, index) => {
        const name = enabledNames[index];
        if (outcome.status === "fulfilled") {
          successes.push(outcome.value);
          providers[name] = {
            status: "ok",
            count: outcome.value.articles.length,
            ...(name === "newsapi" && input.category === "Global"
              ? {
                  note: `NewsAPI 'general' scoped to country '${outcome.value.country ?? newsApiConfig?.newsApiCountry}'`,
                }
              : {}),
          };
        } else {
          failedProviderName = name;
          if (!firstFailureError) {
            firstFailureError = outcome.reason;
          }
          providers[name] = { status: "failed", count: 0 };
        }
      });

      if (successes.length === 0) {
        logger.warn({
          event: "news_provider_degraded",
          category: input.category,
          page: input.page,
          limit: input.limit,
          providers,
          failedProvider: failedProviderName,
          errorStatusCode:
            firstFailureError instanceof AppError
              ? firstFailureError.statusCode
              : 502,
        });
        if (firstFailureError instanceof AppError) {
          throw firstFailureError;
        }
        throw new AppError(
          "Unable to fetch news from upstream providers right now.",
          502
        );
      }

      if (failedProviderName) {
        logger.warn({
          event: "news_provider_degraded",
          category: input.category,
          page: input.page,
          limit: input.limit,
          providers,
          failedProvider: failedProviderName,
          errorStatusCode:
            firstFailureError instanceof AppError
              ? firstFailureError.statusCode
              : 502,
        });
      }

      const merged = sortArticlesNewestFirst(
        deduplicateArticles(successes.flatMap((s) => s.articles))
      );

      const targetCache = deps?.articleCache ?? defaultArticleCache;
      targetCache.putMany(merged);
      ingestArticlesInBackground(merged, {
        config,
        aiClient: deps?.aiClient,
      });

      const sliced = merged.slice(startIndex, endIndex);
      const anyProviderHasMore = successes.some(
        (s) => s.totalResults > s.fetchedCount
      );
      const maxReportedTotal = Math.max(
        merged.length,
        ...successes.map((s) => s.totalResults)
      );
      const totalResults = anyProviderHasMore
        ? maxReportedTotal
        : merged.length;
      const hasMore =
        sliced.length > 0 &&
        (merged.length > endIndex ||
          (anyProviderHasMore &&
            sliced.length === input.limit &&
            endIndex < totalResults));

      const providerLabel: AggregatedProviderLabel =
        successes.length > 1 ? "combined" : successes[0].provider;

      const response: PaginatedNewsResponse = {
        articles: sliced,
        page: input.page,
        limit: input.limit,
        totalResults,
        hasMore,
        category: input.category,
        provider: providerLabel,
        providers,
      };

      // Cache only complete results (all enabled providers succeeded) so transient failures recover cleanly.
      if (successes.length === enabledNames.length) {
        storeCachedResponse(cacheKey, nowImpl(), response);
      }

      logger.info({
        event: "news_aggregation",
        category: input.category,
        page: input.page,
        limit: input.limit,
        provider: providerLabel,
        providers,
        articleCount: sliced.length,
        cacheHit: false,
      });

      return response;
    },

    async getArticleDetail(articleId: string): Promise<Article> {
      const targetCache = deps?.articleCache ?? defaultArticleCache;
      const article =
        (await resolveArticleById(articleId, {
          articleCache: targetCache,
          db: deps?.db,
        })) ??
        (await resolveServerSideArticle(
          { articleId },
          {
            articleCache: targetCache,
            db: deps?.db,
            aiClient: deps?.aiClient,
            config: deps?.config,
          }
        ));

      if (!article) {
        throw new AppError(
          "Article not found in active feed cache or saved records.",
          404
        );
      }

      return article;
    },

    clearFeedCache(): void {
      combinedFeedCache.clear();
    },

    getFeedCacheSize(): number {
      return combinedFeedCache.size;
    },
  };
}

export const defaultNewsService = createNewsService();

export async function getCategoryNewsFeed(
  input: GetCategoryNewsFeedInput,
  deps?: NewsServiceDeps
): Promise<PaginatedNewsResponse> {
  if (!deps) {
    return defaultNewsService.getCategoryNewsFeed(input);
  }
  return createNewsService(deps).getCategoryNewsFeed(input);
}

export async function getArticleDetail(
  articleId: string,
  deps?: NewsServiceDeps
): Promise<Article> {
  if (!deps) {
    return defaultNewsService.getArticleDetail(articleId);
  }
  return createNewsService(deps).getArticleDetail(articleId);
}
