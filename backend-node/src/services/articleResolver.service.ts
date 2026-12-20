import type { Db } from "mongodb";
import {
  EnvConfig,
  loadEnvConfig,
  validateAiServiceConfig,
} from "../config/env";
import type { Article } from "../models/news.model";
import {
  BOOKMARKS_COLLECTION,
  READING_HISTORY_COLLECTION,
} from "../models/userData.model";
import {
  buildArticleId,
  cleanText,
  normalizeImageUrl,
  normalizePublishedTimestamp,
} from "../utils/articleNormalization";
import { AiClient, createAiClient } from "./aiClient.service";
import {
  ArticleCache,
  articleCache as defaultArticleCache,
} from "./articleCache.service";

const HTML_TAG_RE = /<[^>]*>/g;

export interface ArticleResolverDeps {
  articleCache?: ArticleCache;
  db?: Db;
  demoUserId?: string;
  aiClient?: AiClient;
  config?: EnvConfig;
}

export interface ResolveTrustedArticleInput {
  articleId: string;
  userId?: string;
  fallback?: unknown;
}

function sanitizePlainText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return cleanText(value.replace(HTML_TAG_RE, ""));
}

function sanitizeFallbackArticle(
  articleId: string,
  fallback: unknown
): Article | null {
  if (!fallback || typeof fallback !== "object" || Array.isArray(fallback)) {
    return null;
  }

  const raw = fallback as Record<string, unknown>;
  const rawUrl = cleanText(raw.url);
  const lowerUrl = rawUrl.toLowerCase();
  if (!lowerUrl.startsWith("http://") && !lowerUrl.startsWith("https://")) {
    return null;
  }

  // Enforce stable SHA-256 URL-to-ID integrity so clients cannot spoof IDs.
  const derivedId = buildArticleId(rawUrl);
  if (derivedId !== articleId) {
    return null;
  }
  if (typeof raw.id === "string" && raw.id.trim() !== articleId) {
    return null;
  }

  const title = sanitizePlainText(raw.title);
  if (!title) {
    return null;
  }

  const description = sanitizePlainText(raw.description);
  const content = sanitizePlainText(raw.content) || description;
  const source = sanitizePlainText(raw.source) || "Unknown Source";
  const author = sanitizePlainText(raw.author) || source;
  const category = sanitizePlainText(raw.category) || "Global";

  return {
    id: articleId,
    title,
    description,
    content,
    imageUrl: normalizeImageUrl(raw.imageUrl),
    source,
    author,
    publishedAt: normalizePublishedTimestamp(raw.publishedAt),
    category,
    url: rawUrl,
    hasFullContent: Boolean(raw.hasFullContent),
  };
}

/**
 * Resolves an article strictly from server-side article cache (and read-only
 * persisted bookmarks/reading_history when an explicit Db instance is provided).
 */
export async function resolveArticleById(
  articleId: string,
  deps?: ArticleResolverDeps
): Promise<Article | null> {
  const cache = deps?.articleCache ?? defaultArticleCache;
  const cached = cache.get(articleId);
  if (cached) {
    return cached;
  }

  if (!deps?.db) {
    return null;
  }

  const userId = deps.demoUserId ?? "demo-user-01";
  try {
    for (const collectionName of [
      BOOKMARKS_COLLECTION,
      READING_HISTORY_COLLECTION,
    ] as const) {
      const doc = await deps.db
        .collection<{ userId: string; articleId: string; article?: Article }>(
          collectionName
        )
        .findOne({ userId, articleId }, { projection: { _id: 0, article: 1 } });
      if (doc?.article && typeof doc.article === "object") {
        cache.put(doc.article);
        return doc.article;
      }
    }
  } catch {
    return null;
  }

  return null;
}

/**
 * Authenticated user-scoped trusted article resolution:
 * 1. Server-side ArticleCache
 * 2. Authenticated user's own MongoDB bookmarks/reading_history records
 * 3. Validated, HTML-sanitized fallback whose SHA-256(url) matches articleId
 */
export async function resolveTrustedArticle(
  input: ResolveTrustedArticleInput,
  deps?: ArticleResolverDeps
): Promise<Article | null> {
  const cache = deps?.articleCache ?? defaultArticleCache;
  const cached = cache.get(input.articleId);
  if (cached) {
    return cached;
  }

  if (deps?.db && input.userId) {
    try {
      for (const collectionName of [
        BOOKMARKS_COLLECTION,
        READING_HISTORY_COLLECTION,
      ] as const) {
        const doc = await deps.db
          .collection<{ userId: string; articleId: string; article?: Article }>(
            collectionName
          )
          .findOne(
            { userId: input.userId, articleId: input.articleId },
            { projection: { _id: 0, article: 1 } }
          );
        if (doc?.article && typeof doc.article === "object") {
          cache.put(doc.article);
          return doc.article;
        }
      }
    } catch {
      // Allow verified sanitized fallback or return null below
    }
  }

  return sanitizeFallbackArticle(input.articleId, input.fallback);
}

/**
 * Strictly server-side article resolution for AI endpoints (Ask the Article / Summarize)
 * and post-restart recovery:
 * 1. Fast path: server ArticleCache
 * 2. Authenticated user's own MongoDB bookmarks/reading_history records
 * 3. Trusted persistent recovery from Python ChromaDB metadata via internal endpoint,
 *    strictly validated against canonical SHA-256 URL hash (`buildArticleId(url) === articleId`)
 * Never trusts arbitrary client-provided article text/titles.
 */
export async function resolveServerSideArticle(
  input: { articleId: string; userId?: string },
  deps?: ArticleResolverDeps
): Promise<Article | null> {
  const fromPrimary = await resolveTrustedArticle(
    {
      articleId: input.articleId,
      userId: input.userId,
      fallback: undefined,
    },
    deps
  );
  if (fromPrimary) {
    return fromPrimary;
  }

  let client = deps?.aiClient;
  if (!client) {
    const activeConfig = deps?.config ?? loadEnvConfig();
    try {
      validateAiServiceConfig(activeConfig);
      client = createAiClient({ config: activeConfig });
    } catch {
      return null;
    }
  }

  if (!client.isConfigured()) {
    return null;
  }

  const recovered = await client.getArticleById(input.articleId);
  if (!recovered || typeof recovered.url !== "string") {
    return null;
  }

  const normalized = sanitizeFallbackArticle(input.articleId, recovered);
  if (!normalized) {
    return null;
  }

  const cache = deps?.articleCache ?? defaultArticleCache;
  cache.put(normalized);
  return normalized;
}
