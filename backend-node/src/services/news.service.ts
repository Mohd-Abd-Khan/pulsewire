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
  TrendingCategoryFilter,
  TrendingDataSource,
  TrendingTopicsResponse,
  TrendingWindow,
} from "../models/news.model";
import { AppError } from "../utils/AppError";
import {
  deduplicateArticles,
  sortArticlesNewestFirst,
} from "../utils/articleNormalization";
import {
  AiClient,
  createAiClient,
  ingestArticlesInBackground,
  RelatedArticleItem,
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
import {
  analyzeTrendingTopics,
  MAX_TRENDING_ARTICLES_PROCESSED,
} from "./trendingTopics.service";

export const COMBINED_FEED_CACHE_TTL_MS = 60_000;
export const TRENDING_CACHE_TTL_MS = 120_000;
export const MAX_COMBINED_FEED_CACHE_ENTRIES = 200;
export const GNEWS_MAX_PAGE_SIZE = 20;
const ALL_NEWS_CATEGORIES: readonly NewsCategory[] = [
  "Tech",
  "Finance",
  "Global",
  "Sports",
];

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
  trendingCacheTtlMs?: number;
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

export interface RelatedNewsResponse {
  articleId: string;
  relatedArticles: RelatedArticleItem[];
  totalResults: number;
  minSimilarityApplied: number;
  embeddingReused: boolean;
}

interface CachedRelatedEntry {
  cachedAtMs: number;
  response: RelatedNewsResponse;
}

interface CachedTrendingEntry {
  cachedAtMs: number;
  response: TrendingTopicsResponse;
}

export interface GetTrendingTopicsInput {
  window: TrendingWindow;
  category: TrendingCategoryFilter;
  limit: number;
}

export interface NewsService {
  getCategoryNewsFeed(
    input: GetCategoryNewsFeedInput
  ): Promise<PaginatedNewsResponse>;
  getArticleDetail(articleId: string): Promise<Article>;
  getRelatedArticles(input: {
    articleId: string;
    limit: number;
  }): Promise<RelatedNewsResponse>;
  getTrendingTopics(input: GetTrendingTopicsInput): Promise<TrendingTopicsResponse>;
  clearFeedCache(): void;
  getFeedCacheSize(): number;
}

export function createNewsService(deps?: NewsServiceDeps): NewsService {
  const nowImpl = deps?.now ?? (() => Date.now());
  const cacheTtlMs = deps?.feedCacheTtlMs ?? COMBINED_FEED_CACHE_TTL_MS;
  const trendingCacheTtlMs = deps?.trendingCacheTtlMs ?? TRENDING_CACHE_TTL_MS;
  const maxCacheEntries =
    deps?.maxFeedCacheEntries ?? MAX_COMBINED_FEED_CACHE_ENTRIES;
  const gnewsProvider = deps?.gnewsProvider ?? defaultGNewsProvider;
  const newsApiProvider = deps?.newsApiProvider ?? defaultNewsApiProvider;

  const combinedFeedCache = new Map<string, CachedCombinedEntry>();
  const relatedCache = new Map<string, CachedRelatedEntry>();
  const trendingCache = new Map<string, CachedTrendingEntry>();
  const inFlightTrending = new Map<string, Promise<TrendingTopicsResponse>>();

  function cloneTrendingResponse(
    res: TrendingTopicsResponse,
    limit: number,
    cacheHit: boolean
  ): TrendingTopicsResponse {
    const slicedTopics = res.topics.slice(0, limit).map((topic) => ({
      ...topic,
      sources: [...topic.sources],
      scoreBreakdown: { ...topic.scoreBreakdown },
      representativeArticle: { ...topic.representativeArticle },
      relatedArticleIds: [...topic.relatedArticleIds],
      sampleArticles: topic.sampleArticles.map((art) => ({ ...art })),
    }));
    return {
      ...res,
      limit,
      totalTopics: slicedTopics.length,
      cacheHit,
      topics: slicedTopics,
      providers: res.providers
        ? {
            gnews: { ...res.providers.gnews },
            newsapi: { ...res.providers.newsapi },
          }
        : undefined,
      windowCoverage: { ...res.windowCoverage },
    };
  }

  function pruneExpiredTrendingCache(currentMs: number): void {
    for (const [key, entry] of trendingCache.entries()) {
      if (currentMs - entry.cachedAtMs >= trendingCacheTtlMs) {
        trendingCache.delete(key);
      }
    }
  }

  function getCachedTrendingResponse(
    cacheKey: string,
    limit: number,
    currentMs: number
  ): TrendingTopicsResponse | null {
    const entry = trendingCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (currentMs - entry.cachedAtMs >= trendingCacheTtlMs) {
      trendingCache.delete(cacheKey);
      return null;
    }
    return cloneTrendingResponse(entry.response, limit, true);
  }

  function storeTrendingResponse(
    cacheKey: string,
    currentMs: number,
    response: TrendingTopicsResponse
  ): void {
    pruneExpiredTrendingCache(currentMs);
    if (trendingCache.has(cacheKey)) {
      trendingCache.delete(cacheKey);
    }
    trendingCache.set(cacheKey, {
      cachedAtMs: currentMs,
      response: cloneTrendingResponse(response, 20, false),
    });

    while (trendingCache.size > maxCacheEntries) {
      const oldestKey = trendingCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      trendingCache.delete(oldestKey);
    }
  }

  function pruneExpiredRelatedCache(currentMs: number): void {
    for (const [key, entry] of relatedCache.entries()) {
      if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
        relatedCache.delete(key);
      }
    }
  }

  function cloneRelatedResponse(res: RelatedNewsResponse): RelatedNewsResponse {
    return {
      ...res,
      relatedArticles: res.relatedArticles.map((item) => ({
        ...item,
        article: { ...item.article },
      })),
    };
  }

  function getCachedRelatedResponse(
    cacheKey: string,
    currentMs: number
  ): RelatedNewsResponse | null {
    const entry = relatedCache.get(cacheKey);
    if (!entry) {
      return null;
    }
    if (currentMs - entry.cachedAtMs >= cacheTtlMs) {
      relatedCache.delete(cacheKey);
      return null;
    }
    return cloneRelatedResponse(entry.response);
  }

  function storeRelatedResponse(
    cacheKey: string,
    currentMs: number,
    response: RelatedNewsResponse
  ): void {
    pruneExpiredRelatedCache(currentMs);
    if (relatedCache.has(cacheKey)) {
      relatedCache.delete(cacheKey);
    }
    relatedCache.set(cacheKey, {
      cachedAtMs: currentMs,
      response: cloneRelatedResponse(response),
    });

    while (relatedCache.size > maxCacheEntries) {
      const oldestKey = relatedCache.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      relatedCache.delete(oldestKey);
    }
  }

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

  const service: NewsService = {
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

    async getRelatedArticles(input: {
      articleId: string;
      limit: number;
    }): Promise<RelatedNewsResponse> {
      const cacheKey = `related:${input.articleId}:${input.limit}`;
      const cachedHit = getCachedRelatedResponse(cacheKey, nowImpl());
      if (cachedHit) {
        return cachedHit;
      }

      const config = deps?.config ?? loadEnvConfig();
      const targetCache = deps?.articleCache ?? defaultArticleCache;
      const aiClient = deps?.aiClient ?? createAiClient({ config });
      if (!aiClient.isConfigured()) {
        throw new AppError(
          "Semantic related-news service is currently unavailable.",
          503
        );
      }

      const cachedArticle = targetCache.get(input.articleId) ?? undefined;
      const aiResult = await aiClient.getRelatedArticles({
        articleId: input.articleId,
        article: cachedArticle,
        limit: input.limit,
      });

      if (aiResult.sourceFound === false) {
        throw new AppError(
          "Article not found in active feed cache or indexed records.",
          404
        );
      }

      const relatedArticles = (aiResult.relatedArticles ?? [])
        .filter((item) => item?.article?.id && item.article.id !== input.articleId)
        .slice(0, input.limit);

      const response: RelatedNewsResponse = {
        articleId: input.articleId,
        relatedArticles,
        totalResults: relatedArticles.length,
        minSimilarityApplied: aiResult.minSimilarityApplied,
        embeddingReused: Boolean(aiResult.embeddingReused),
      };

      storeRelatedResponse(cacheKey, nowImpl(), response);
      return cloneRelatedResponse(response);
    },

    async getTrendingTopics(
      input: GetTrendingTopicsInput
    ): Promise<TrendingTopicsResponse> {
      const config = deps?.config ?? loadEnvConfig();
      const gnewsConfig = tryValidateGNews(config);
      const newsApiConfig = tryValidateNewsApi(config);
      const targetCache = deps?.articleCache ?? defaultArticleCache;

      const modeKey = `${gnewsConfig ? "g" : "-"}${newsApiConfig ? `n:${newsApiConfig.newsApiCountry}` : "-"}`;
      const cacheKey = `trending:${input.window}:${input.category}:${modeKey}`;

      const cachedHit = getCachedTrendingResponse(
        cacheKey,
        input.limit,
        nowImpl()
      );
      if (cachedHit) {
        return cachedHit;
      }

      const existingInFlight = inFlightTrending.get(cacheKey);
      if (existingInFlight) {
        const sharedResult = await existingInFlight;
        return cloneTrendingResponse(sharedResult, input.limit, false);
      }

      const computePromise = (async (): Promise<TrendingTopicsResponse> => {
        const targetCategories: readonly NewsCategory[] =
          input.category === "all" ? ALL_NEWS_CATEGORIES : [input.category];

        const feedArticles: Article[] = [];
        let firstProviderFailure: unknown = null;
        let succeededFeeds = 0;

        const aggregatedProviders: Record<
          NewsProviderName,
          ProviderFetchMetadata
        > = {
          gnews: { status: gnewsConfig ? "failed" : "unconfigured", count: 0 },
          newsapi: {
            status: newsApiConfig ? "failed" : "unconfigured",
            count: 0,
          },
        };

        if (gnewsConfig || newsApiConfig) {
          const settledFeeds = await Promise.allSettled(
            targetCategories.map((cat) =>
              service.getCategoryNewsFeed({
                category: cat,
                page: 1,
                limit: 20,
              })
            )
          );

          for (const outcome of settledFeeds) {
            if (outcome.status === "fulfilled") {
              succeededFeeds += 1;
              feedArticles.push(...outcome.value.articles);
              const provMeta = outcome.value.providers;
              if (provMeta) {
                for (const name of ["gnews", "newsapi"] as const) {
                  if (provMeta[name].status === "ok") {
                    aggregatedProviders[name] = {
                      status: "ok",
                      count:
                        aggregatedProviders[name].count + provMeta[name].count,
                    };
                  }
                }
              }
            } else if (!firstProviderFailure) {
              firstProviderFailure = outcome.reason;
            }
          }
        }

        const cachedRecent = targetCache
          .getRecent(MAX_TRENDING_ARTICLES_PROCESSED)
          .filter(
            (art) =>
              input.category === "all" || art.category === input.category
          );

        if (succeededFeeds === 0 && cachedRecent.length === 0) {
          if (firstProviderFailure instanceof AppError) {
            throw firstProviderFailure;
          }
          if (!gnewsConfig && !newsApiConfig) {
            throw new AppError(
              "No news provider API key is configured. Set GNEWS_API_KEY or NEWS_API_KEY.",
              503
            );
          }
          throw new AppError(
            "Unable to compute trending topics because upstream news providers failed.",
            502
          );
        }

        const feedIdSet = new Set(feedArticles.map((art) => art.id));
        const extraFromCache = cachedRecent.filter(
          (art) => !feedIdSet.has(art.id)
        );
        const combinedCandidates = [...feedArticles, ...extraFromCache];

        let dataSource: TrendingDataSource = "providers";
        if (succeededFeeds === 0) {
          dataSource = "cache_fallback";
        } else if (extraFromCache.length > 0) {
          dataSource = "providers+cache";
        }

        const currentMs = nowImpl();
        const analysis = analyzeTrendingTopics(combinedCandidates, {
          window: input.window,
          category: input.category,
          limit: 20,
          nowMs: currentMs,
        });

        const fullResponse: TrendingTopicsResponse = {
          topics: analysis.topics,
          window: input.window,
          category: input.category,
          limit: 20,
          totalTopics: analysis.topics.length,
          articlesAnalyzed: analysis.articlesAnalyzed,
          deduplicatedArticlesCount: analysis.deduplicatedArticlesCount,
          generatedAt: new Date(currentMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
          cacheHit: false,
          dataSource,
          providers: aggregatedProviders,
          windowCoverage: analysis.windowCoverage,
        };

        // Only cache full results when upstream succeeded (or providers are unconfigured in cache-only mode)
        if (
          succeededFeeds === targetCategories.length ||
          (!gnewsConfig && !newsApiConfig)
        ) {
          storeTrendingResponse(cacheKey, currentMs, fullResponse);
        }

        return fullResponse;
      })().finally(() => {
        inFlightTrending.delete(cacheKey);
      });

      inFlightTrending.set(cacheKey, computePromise);
      const computed = await computePromise;
      return cloneTrendingResponse(computed, input.limit, false);
    },

    clearFeedCache(): void {
      combinedFeedCache.clear();
      relatedCache.clear();
      trendingCache.clear();
      inFlightTrending.clear();
    },

    getFeedCacheSize(): number {
      return combinedFeedCache.size;
    },
  };

  return service;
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

export async function getRelatedArticles(
  input: { articleId: string; limit?: number },
  deps?: NewsServiceDeps
): Promise<RelatedNewsResponse> {
  const payload = { articleId: input.articleId, limit: input.limit ?? 5 };
  if (!deps) {
    return defaultNewsService.getRelatedArticles(payload);
  }
  return createNewsService(deps).getRelatedArticles(payload);
}
