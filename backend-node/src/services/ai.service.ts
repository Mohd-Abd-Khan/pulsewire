import type { Db } from "mongodb";
import { EnvConfig, loadEnvConfig } from "../config/env";
import type { NewsCategory } from "../models/news.model";
import { AppError } from "../utils/AppError";
import {
  AiClient,
  AskArticleAiPayload,
  createAiClient,
  defaultAiClient,
  DiscoverAiPayload,
  PythonHealthPayload,
  SummarizeAiPayload,
  SummaryLength,
} from "./aiClient.service";
import {
  ArticleCache,
  articleCache as defaultArticleCache,
} from "./articleCache.service";
import { resolveServerSideArticle } from "./articleResolver.service";
import { createNewsService, NewsServiceDeps } from "./news.service";

export interface AiOrchestrationDeps {
  db?: Db;
  config?: EnvConfig;
  articleCache?: ArticleCache;
  aiClient?: AiClient;
  newsServiceDeps?: NewsServiceDeps;
}

export interface ExpressAiHealthResponse {
  status: "ok" | "unavailable" | "unconfigured";
  configured: boolean;
  reachable: boolean;
  aiService?: PythonHealthPayload;
  detail?: string;
  timestamp: string;
}

export function createAiService(deps?: AiOrchestrationDeps) {
  const cache = deps?.articleCache ?? defaultArticleCache;

  function resolveClient(): AiClient {
    if (deps?.aiClient) {
      return deps.aiClient;
    }
    if (deps?.config) {
      return createAiClient({ config: deps.config });
    }
    return defaultAiClient;
  }

  async function getAiHealth(): Promise<ExpressAiHealthResponse> {
    const config = deps?.config ?? loadEnvConfig();
    const client = resolveClient();
    const configured = client.isConfigured() || Boolean(config.aiServiceUrl);
    const timestamp = new Date().toISOString();

    if (!config.aiServiceUrl && !deps?.aiClient) {
      return {
        status: "unconfigured",
        configured,
        reachable: false,
        detail: "AI_SERVICE_URL is not configured.",
        timestamp,
      };
    }

    try {
      const health = await client.getHealth();
      return {
        status: health.status === "ok" ? "ok" : "unavailable",
        configured: client.isConfigured(),
        reachable: true,
        aiService: health,
        timestamp,
      };
    } catch (err) {
      return {
        status: "unavailable",
        configured: client.isConfigured(),
        reachable: false,
        detail:
          err instanceof Error
            ? err.message
            : "Unable to reach internal AI service.",
        timestamp,
      };
    }
  }

  async function askArticle(input: {
    userId: string;
    articleId: string;
    question: string;
    topK?: number;
  }): Promise<AskArticleAiPayload> {
    const client = resolveClient();
    const article = await resolveServerSideArticle(
      { articleId: input.articleId, userId: input.userId },
      { db: deps?.db, articleCache: cache, aiClient: client, config: deps?.config }
    );

    if (!article) {
      throw new AppError(
        "Article not found in active feed cache or your saved records. Open a story from Discover, Bookmarks, or History first.",
        404
      );
    }

    return client.askArticle({
      article,
      question: input.question,
      topK: input.topK,
    });
  }

  async function discoverNews(input: {
    query: string;
    category?: NewsCategory;
    page?: number;
    limit?: number;
  }): Promise<DiscoverAiPayload> {
    let seedArticles = cache.getRecent(30);

    // If the server cache is cold, attempt best-effort feed warm-up before RAG discovery.
    const activeConfig = deps?.config ?? loadEnvConfig();
    if (
      seedArticles.length === 0 &&
      (deps?.newsServiceDeps !== undefined || activeConfig.nodeEnv !== "test")
    ) {
      try {
        const newsService = createNewsService({
          ...(deps?.newsServiceDeps ?? {}),
          articleCache: cache,
          config: activeConfig,
        });
        const feed = await newsService.getCategoryNewsFeed({
          category: input.category ?? "Tech",
          page: 1,
          limit: 12,
        });
        cache.putMany(feed.articles);
        seedArticles = cache.getRecent(30);
      } catch {
        // Proceed cleanly even if external news providers are unconfigured or rate-limited.
      }
    }

    const result = await resolveClient().discover({
      query: input.query,
      category: input.category,
      page: input.page,
      limit: input.limit,
      seedArticles,
    });

    if (Array.isArray(result.articles) && result.articles.length > 0) {
      cache.putMany(result.articles);
    }

    return result;
  }

  async function summarizeArticle(input: {
    userId: string;
    articleId: string;
    summaryLength: SummaryLength;
  }): Promise<SummarizeAiPayload> {
    const client = resolveClient();
    const article = await resolveServerSideArticle(
      { articleId: input.articleId, userId: input.userId },
      { db: deps?.db, articleCache: cache, aiClient: client, config: deps?.config }
    );

    if (!article) {
      throw new AppError(
        "Article not found in active feed cache or your saved records.",
        404
      );
    }

    return client.summarize({
      article,
      summaryLength: input.summaryLength,
    });
  }

  return {
    getAiHealth,
    askArticle,
    discoverNews,
    summarizeArticle,
  };
}
