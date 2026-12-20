import type { Db } from "mongodb";
import { getDatabase } from "../config/database";
import type { HistoryRecord, SavedArticleRecord } from "../models/userData.model";
import {
  deleteUserBookmark,
  insertUserBookmark,
  listBookmarksByUser,
  listHistoryByUser,
  upsertUserHistory,
} from "../repositories/userData.repository";
import { AppError } from "../utils/AppError";
import { ArticleCache } from "./articleCache.service";
import { resolveTrustedArticle } from "./articleResolver.service";

export interface UserDataServiceDeps {
  db?: Db;
  articleCache?: ArticleCache;
  now?: () => Date;
}

function nowUtcIso(now: Date): string {
  return now.toISOString().replace(/\.\d{3}Z$/, "Z");
}

async function runDbOperation<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError("Database service is currently unavailable.", 503, false);
  }
}

export async function listBookmarksForUser(
  userId: string,
  limit: number,
  deps?: UserDataServiceDeps
): Promise<{ bookmarks: SavedArticleRecord[]; count: number; userId: string }> {
  const bookmarks = await runDbOperation(async () =>
    listBookmarksByUser(userId, limit, { db: deps?.db })
  );
  return {
    bookmarks,
    count: bookmarks.length,
    userId,
  };
}

export async function saveBookmarkForUser(
  userId: string,
  payload: { articleId: string; article?: unknown },
  deps?: UserDataServiceDeps
): Promise<{
  message: string;
  alreadyExists: boolean;
  bookmark: SavedArticleRecord;
}> {
  let db = deps?.db;
  if (!db) {
    db = await runDbOperation(() => getDatabase());
  }

  const article = await resolveTrustedArticle(
    {
      articleId: payload.articleId,
      userId,
      fallback: payload.article,
    },
    { db, articleCache: deps?.articleCache }
  );

  if (!article) {
    throw new AppError(
      "Article could not be verified or found to bookmark.",
      404
    );
  }

  const now = deps?.now ? deps.now() : new Date();
  const record: SavedArticleRecord = {
    userId,
    articleId: article.id,
    article,
    savedAt: nowUtcIso(now),
  };

  const result = await runDbOperation(() =>
    insertUserBookmark(record, { db })
  );

  return {
    message: result.alreadyExists
      ? "Article is already bookmarked."
      : "Article saved to bookmarks.",
    alreadyExists: result.alreadyExists,
    bookmark: result.bookmark,
  };
}

export async function removeBookmarkForUser(
  userId: string,
  articleId: string,
  deps?: UserDataServiceDeps
): Promise<{ message: string; articleId: string }> {
  const deleted = await runDbOperation(() =>
    deleteUserBookmark(userId, articleId, { db: deps?.db })
  );

  if (!deleted) {
    throw new AppError("Bookmark not found.", 404);
  }

  return {
    message: "Bookmark removed.",
    articleId,
  };
}

export async function listHistoryForUser(
  userId: string,
  limit: number,
  deps?: UserDataServiceDeps
): Promise<{ history: HistoryRecord[]; count: number; userId: string }> {
  const history = await runDbOperation(async () =>
    listHistoryByUser(userId, limit, { db: deps?.db })
  );

  return {
    history,
    count: history.length,
    userId,
  };
}

export async function recordHistoryForUser(
  userId: string,
  payload: { articleId: string; article?: unknown },
  deps?: UserDataServiceDeps
): Promise<{ message: string; entry: HistoryRecord }> {
  let db = deps?.db;
  if (!db) {
    db = await runDbOperation(() => getDatabase());
  }

  const article = await resolveTrustedArticle(
    {
      articleId: payload.articleId,
      userId,
      fallback: payload.article,
    },
    { db, articleCache: deps?.articleCache }
  );

  if (!article) {
    throw new AppError(
      "Article could not be verified or found to record in history.",
      404
    );
  }

  const now = deps?.now ? deps.now() : new Date();
  const entry: HistoryRecord = {
    userId,
    articleId: article.id,
    article,
    viewedAt: nowUtcIso(now),
  };

  const savedEntry = await runDbOperation(() =>
    upsertUserHistory(entry, { db })
  );

  return {
    message: "Added to reading history.",
    entry: savedEntry,
  };
}
