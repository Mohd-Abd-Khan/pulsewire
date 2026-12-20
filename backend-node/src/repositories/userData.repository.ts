import type { Db } from "mongodb";
import { getDatabase } from "../config/database";
import { ensureUserDataIndexes } from "../config/userDataIndexes";
import {
  BOOKMARKS_COLLECTION,
  HistoryRecord,
  READING_HISTORY_COLLECTION,
  SavedArticleRecord,
} from "../models/userData.model";

export interface UserDataRepositoryOptions {
  db?: Db;
}

async function resolveDb(options?: UserDataRepositoryOptions): Promise<Db> {
  const db = options?.db ?? (await getDatabase());
  await ensureUserDataIndexes(db);
  return db;
}

function isDuplicateKeyError(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: number }).code === 11000
  );
}

export async function listBookmarksByUser(
  userId: string,
  limit: number,
  options?: UserDataRepositoryOptions
): Promise<SavedArticleRecord[]> {
  const db = await resolveDb(options);
  return db
    .collection<SavedArticleRecord>(BOOKMARKS_COLLECTION)
    .find({ userId }, { projection: { _id: 0 } })
    .sort({ savedAt: -1 })
    .limit(limit)
    .toArray();
}

export async function findUserBookmark(
  userId: string,
  articleId: string,
  options?: UserDataRepositoryOptions
): Promise<SavedArticleRecord | null> {
  const db = await resolveDb(options);
  return db
    .collection<SavedArticleRecord>(BOOKMARKS_COLLECTION)
    .findOne({ userId, articleId }, { projection: { _id: 0 } });
}

export async function insertUserBookmark(
  record: SavedArticleRecord,
  options?: UserDataRepositoryOptions
): Promise<{ alreadyExists: boolean; bookmark: SavedArticleRecord }> {
  const db = await resolveDb(options);
  const collection = db.collection<SavedArticleRecord>(BOOKMARKS_COLLECTION);

  const existing = await collection.findOne(
    { userId: record.userId, articleId: record.articleId },
    { projection: { _id: 0 } }
  );
  if (existing) {
    return { alreadyExists: true, bookmark: existing };
  }

  try {
    await collection.insertOne({ ...record });
    return { alreadyExists: false, bookmark: record };
  } catch (err) {
    if (isDuplicateKeyError(err)) {
      const raced = await collection.findOne(
        { userId: record.userId, articleId: record.articleId },
        { projection: { _id: 0 } }
      );
      if (raced) {
        return { alreadyExists: true, bookmark: raced };
      }
    }
    throw err;
  }
}

export async function deleteUserBookmark(
  userId: string,
  articleId: string,
  options?: UserDataRepositoryOptions
): Promise<boolean> {
  const db = await resolveDb(options);
  const result = await db
    .collection<SavedArticleRecord>(BOOKMARKS_COLLECTION)
    .deleteOne({ userId, articleId });
  return result.deletedCount === 1;
}

export async function listHistoryByUser(
  userId: string,
  limit: number,
  options?: UserDataRepositoryOptions
): Promise<HistoryRecord[]> {
  const db = await resolveDb(options);
  return db
    .collection<HistoryRecord>(READING_HISTORY_COLLECTION)
    .find({ userId }, { projection: { _id: 0 } })
    .sort({ viewedAt: -1 })
    .limit(limit)
    .toArray();
}

export async function upsertUserHistory(
  record: HistoryRecord,
  options?: UserDataRepositoryOptions
): Promise<HistoryRecord> {
  const db = await resolveDb(options);
  const collection = db.collection<HistoryRecord>(READING_HISTORY_COLLECTION);

  try {
    await collection.updateOne(
      { userId: record.userId, articleId: record.articleId },
      { $set: { ...record } },
      { upsert: true }
    );
  } catch (err) {
    // Handle concurrent upsert race on unique (userId, articleId) index cleanly.
    if (isDuplicateKeyError(err)) {
      await collection.updateOne(
        { userId: record.userId, articleId: record.articleId },
        { $set: { ...record } },
        { upsert: false }
      );
    } else {
      throw err;
    }
  }

  return record;
}
