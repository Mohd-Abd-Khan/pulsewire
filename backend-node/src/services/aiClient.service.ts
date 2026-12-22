import {
  EnvConfig,
  loadEnvConfig,
  validateAiServiceConfig,
} from "../config/env";
import type { Article, NewsCategory } from "../models/news.model";
import { AppError } from "../utils/AppError";

export type SummaryLength = "short" | "medium" | "detailed";

export interface CitationItem {
  articleId: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  category: string;
  snippet?: string;
  relevanceScore?: number | null;
}

export interface EvaluationSummary {
  retrievedChunks: number;
  uniqueArticles: number;
  maxSimilarity: number | null;
  meanSimilarity: number | null;
  groundingOverlapRatio: number;
  citationCount: number;
  promptInjectionDetected: boolean;
  contextChars: number;
}

export interface PythonHealthPayload {
  status: "ok" | "degraded";
  service: string;
  version: string;
  embeddingModel: string;
  geminiModel: string;
  geminiConfigured: boolean;
  internalSecretConfigured: boolean;
  chromaReady: boolean;
  indexedChunksCount: number;
  indexedArticlesCount: number;
  timestamp: string;
}

export interface IngestArticlesPayload {
  indexedCount: number;
  updatedCount: number;
  unchangedCount: number;
  skippedCount: number;
  chunksWritten: number;
  articleIds: string[];
  skippedReasons: string[];
}

export interface AskArticleAiPayload {
  articleId: string;
  question: string;
  answer: string;
  grounded: boolean;
  insufficientEvidence: boolean;
  mode: string;
  retrievalMode: "direct-context" | "article-rag" | "insufficient-context";
  citations: CitationItem[];
  hasFullContent: boolean;
  limitations: string | null;
  disclaimer: string;
  evaluation: EvaluationSummary;
}

export interface DiscoverAiPayload {
  query: string;
  answer: string;
  explanation: string;
  interpretedCategory: string | null;
  extractedKeywords: string[];
  searchQueryUsed: string;
  articles: Article[];
  citations: CitationItem[];
  insufficientEvidence: boolean;
  totalResults: number;
  provider: string;
  mode: string;
  evaluation: EvaluationSummary;
}

export interface SummarizeAiPayload {
  articleId: string;
  bullets: string[];
  summary: string;
  summaryLength: SummaryLength;
  mode: string;
  isFallback: boolean;
  hasFullContent: boolean;
  limitations: string | null;
  disclaimer: string;
  citations: CitationItem[];
  evaluation: EvaluationSummary;
}

export interface RelatedArticleItem {
  article: Article;
  similarityScore: number;
  matchedSnippet: string;
}

export interface RelatedArticlesAiPayload {
  sourceArticleId: string;
  sourceFound: boolean;
  relatedArticles: RelatedArticleItem[];
  totalResults: number;
  embeddingReused: boolean;
  minSimilarityApplied: number;
}

export interface AiClient {
  isConfigured(): boolean;
  getHealth(): Promise<PythonHealthPayload>;
  getArticleById(articleId: string): Promise<Article | null>;
  getRelatedArticles(input: {
    articleId: string;
    article?: Article;
    limit?: number;
    minSimilarity?: number;
  }): Promise<RelatedArticlesAiPayload>;
  ingestArticles(
    articles: readonly Article[],
    replaceExisting?: boolean
  ): Promise<IngestArticlesPayload>;
  askArticle(input: {
    article: Article;
    question: string;
    topK?: number;
  }): Promise<AskArticleAiPayload>;
  discover(input: {
    query: string;
    category?: NewsCategory;
    page?: number;
    limit?: number;
    seedArticles?: Article[];
  }): Promise<DiscoverAiPayload>;
  summarize(input: {
    article: Article;
    summaryLength: SummaryLength;
  }): Promise<SummarizeAiPayload>;
}

export interface AiClientDeps {
  config?: EnvConfig;
  fetchFn?: typeof fetch;
}

function redactSecret(text: string, secret: string): string {
  const trimmed = secret.trim();
  if (trimmed.length >= 4 && text.includes(trimmed)) {
    return text.replaceAll(trimmed, "[REDACTED]");
  }
  return text;
}

export function createAiClient(deps?: AiClientDeps): AiClient {
  const fetchImpl = deps?.fetchFn ?? fetch;

  function resolveConfig(requireSecret: boolean): {
    baseUrl: string;
    secret: string;
    timeoutMs: number;
  } {
    const config = deps?.config ?? loadEnvConfig();
    if (!requireSecret) {
      if (!config.aiServiceUrl) {
        throw new AppError("AI service URL is not configured.", 503);
      }
      return {
        baseUrl: config.aiServiceUrl,
        secret: config.aiInternalSecret,
        timeoutMs: config.aiRequestTimeoutMs,
      };
    }

    let validated;
    try {
      validated = validateAiServiceConfig(config);
    } catch {
      throw new AppError(
        "AI intelligence service is not configured on the server.",
        503
      );
    }

    return {
      baseUrl: validated.aiServiceUrl,
      secret: validated.aiInternalSecret,
      timeoutMs: validated.aiRequestTimeoutMs,
    };
  }

  async function requestJson<T>(
    path: string,
    options: {
      method: "GET" | "POST" | "DELETE";
      body?: unknown;
      requireSecret: boolean;
      retryOnTransientNetworkError?: boolean;
    }
  ): Promise<T> {
    const { baseUrl, secret, timeoutMs } = resolveConfig(options.requireSecret);
    const maxAttempts = options.retryOnTransientNetworkError ? 2 : 1;
    let lastError: AppError | null = null;

    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      try {
        const headers: Record<string, string> = {
          "Content-Type": "application/json",
        };
        if (options.requireSecret) {
          headers["X-Internal-Secret"] = secret;
        }

        const response = await fetchImpl(`${baseUrl}${path}`, {
          method: options.method,
          headers,
          body:
            options.body !== undefined
              ? JSON.stringify(options.body)
              : undefined,
          signal: controller.signal,
        });

        let payload: Record<string, unknown> | null = null;
        try {
          payload = (await response.json()) as Record<string, unknown>;
        } catch {
          payload = null;
        }

        if (!response.ok) {
          const detailRaw =
            typeof payload?.detail === "string"
              ? payload.detail
              : `AI service returned status ${response.status}.`;
          const safeDetail = redactSecret(detailRaw, secret);

          if (response.status === 401 || response.status === 403) {
            throw new AppError(
              "Internal AI service authentication failed.",
              503
            );
          }
          if (response.status === 429) {
            throw new AppError(safeDetail, 429);
          }
          if (response.status === 504) {
            throw new AppError(safeDetail, 504);
          }
          if (response.status === 404) {
            throw new AppError(safeDetail, 404);
          }
          if (response.status === 400 || response.status === 422) {
            throw new AppError(safeDetail, 400);
          }
          if (response.status === 503) {
            throw new AppError(safeDetail, 503);
          }
          throw new AppError(
            "AI service is temporarily unable to process the request.",
            502
          );
        }

        return payload as unknown as T;
      } catch (err) {
        if (err instanceof AppError) {
          lastError = err;
          if (err.statusCode !== 502 && err.statusCode !== 503) {
            throw err;
          }
        } else if (err instanceof Error && err.name === "AbortError") {
          lastError = new AppError(
            "AI service request timed out. Please try again.",
            504
          );
        } else {
          lastError = new AppError(
            "AI intelligence service is currently unavailable.",
            503
          );
        }
      } finally {
        clearTimeout(timer);
      }
    }

    throw (
      lastError ??
      new AppError("AI intelligence service is currently unavailable.", 503)
    );
  }

  return {
    isConfigured(): boolean {
      const config = deps?.config ?? loadEnvConfig();
      try {
        validateAiServiceConfig(config);
        return true;
      } catch {
        return false;
      }
    },

    getHealth(): Promise<PythonHealthPayload> {
      return requestJson<PythonHealthPayload>("/health", {
        method: "GET",
        requireSecret: false,
        retryOnTransientNetworkError: true,
      });
    },

    async getArticleById(articleId: string): Promise<Article | null> {
      try {
        return await requestJson<Article>(
          `/internal/articles/${encodeURIComponent(articleId)}`,
          {
            method: "GET",
            requireSecret: true,
          }
        );
      } catch (err) {
        if (err instanceof AppError && err.statusCode === 404) {
          return null;
        }
        return null;
      }
    },

    getRelatedArticles(input: {
      articleId: string;
      article?: Article;
      limit?: number;
      minSimilarity?: number;
    }): Promise<RelatedArticlesAiPayload> {
      return requestJson<RelatedArticlesAiPayload>(
        "/internal/intelligence/related",
        {
          method: "POST",
          body: input,
          requireSecret: true,
        }
      );
    },

    ingestArticles(
      articles: readonly Article[],
      replaceExisting = true
    ): Promise<IngestArticlesPayload> {
      return requestJson<IngestArticlesPayload>("/internal/articles/ingest", {
        method: "POST",
        body: { articles, replaceExisting },
        requireSecret: true,
        retryOnTransientNetworkError: true,
      });
    },

    askArticle(input: {
      article: Article;
      question: string;
      topK?: number;
    }): Promise<AskArticleAiPayload> {
      return requestJson<AskArticleAiPayload>("/internal/ai/ask-article", {
        method: "POST",
        body: input,
        requireSecret: true,
      });
    },

    discover(input: {
      query: string;
      category?: NewsCategory;
      page?: number;
      limit?: number;
      seedArticles?: Article[];
    }): Promise<DiscoverAiPayload> {
      return requestJson<DiscoverAiPayload>("/internal/ai/discover", {
        method: "POST",
        body: input,
        requireSecret: true,
      });
    },

    summarize(input: {
      article: Article;
      summaryLength: SummaryLength;
    }): Promise<SummarizeAiPayload> {
      return requestJson<SummarizeAiPayload>("/internal/ai/summarize", {
        method: "POST",
        body: input,
        requireSecret: true,
      });
    },
  };
}

export const defaultAiClient = createAiClient();

/**
 * Best-effort non-blocking article indexing triggered after news feed fetches.
 * Never throws or disrupts normal news feed delivery when the AI service is offline.
 */
export function ingestArticlesInBackground(
  articles: readonly Article[],
  deps?: { config?: EnvConfig; aiClient?: AiClient }
): void {
  if (!articles || articles.length === 0) {
    return;
  }
  const client =
    deps?.aiClient ?? createAiClient({ config: deps?.config });
  if (!client.isConfigured()) {
    return;
  }

  const batch = articles.slice(0, 30);
  void client.ingestArticles(batch, true).catch(() => undefined);
}
