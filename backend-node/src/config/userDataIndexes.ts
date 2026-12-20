import type {
  CreateIndexesOptions,
  Db,
  IndexDescriptionInfo,
  IndexSpecification,
} from "mongodb";
import {
  BOOKMARKS_COLLECTION,
  READING_HISTORY_COLLECTION,
} from "../models/userData.model";
import { AppError } from "../utils/AppError";

export interface UserDataIndexSpec {
  collection: string;
  name: string;
  key: IndexSpecification;
  options: CreateIndexesOptions;
}

export const USER_DATA_INDEX_SPECS: readonly UserDataIndexSpec[] = [
  {
    collection: BOOKMARKS_COLLECTION,
    name: "uniq_user_bookmark",
    key: { userId: 1, articleId: 1 },
    options: { name: "uniq_user_bookmark", unique: true },
  },
  {
    collection: BOOKMARKS_COLLECTION,
    name: "user_bookmarks_recent",
    key: { userId: 1, savedAt: -1 },
    options: { name: "user_bookmarks_recent" },
  },
  {
    collection: READING_HISTORY_COLLECTION,
    name: "uniq_user_history",
    key: { userId: 1, articleId: 1 },
    options: { name: "uniq_user_history", unique: true },
  },
  {
    collection: READING_HISTORY_COLLECTION,
    name: "user_history_recent",
    key: { userId: 1, viewedAt: -1 },
    options: { name: "user_history_recent" },
  },
];

const ensuredDbs = new WeakSet<Db>();

function isNamespaceNotFoundError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = (err as { code?: number }).code;
  const codeName = (err as { codeName?: string }).codeName;
  return code === 26 || codeName === "NamespaceNotFound";
}

function stableEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function indexMatchesSpec(
  existing: IndexDescriptionInfo,
  spec: UserDataIndexSpec
): boolean {
  return (
    stableEquals(existing.key, spec.key) &&
    Boolean(existing.unique) === Boolean(spec.options.unique)
  );
}

/**
 * Ensures the four legacy-compatible bookmark/history indexes exist without
 * dropping or unnecessarily recreating existing matching indexes.
 */
export async function ensureUserDataIndexes(db: Db): Promise<{
  created: string[];
  existing: string[];
}> {
  if (ensuredDbs.has(db)) {
    return {
      created: [],
      existing: USER_DATA_INDEX_SPECS.map((s) => s.name),
    };
  }

  const created: string[] = [];
  const existing: string[] = [];
  const existingByCollection = new Map<string, IndexDescriptionInfo[]>();

  for (const spec of USER_DATA_INDEX_SPECS) {
    const col = db.collection(spec.collection);
    if (
      typeof col.indexes !== "function" ||
      typeof col.createIndex !== "function"
    ) {
      // Lightweight test mocks that only stub query methods skip index checks.
      existing.push(spec.name);
      continue;
    }

    let colIndexes = existingByCollection.get(spec.collection);
    if (!colIndexes) {
      try {
        colIndexes = await col.indexes();
      } catch (err) {
        if (isNamespaceNotFoundError(err)) {
          colIndexes = [];
        } else {
          throw err;
        }
      }
      existingByCollection.set(spec.collection, colIndexes);
    }

    const foundByName = colIndexes.find((idx) => idx.name === spec.name);
    const foundEquivalent = colIndexes.find((idx) => indexMatchesSpec(idx, spec));

    if (foundByName) {
      if (!indexMatchesSpec(foundByName, spec)) {
        throw new AppError(
          `Existing index '${spec.name}' on '${spec.collection}' conflicts with required specification.`,
          500,
          false
        );
      }
      existing.push(spec.name);
      continue;
    }

    if (foundEquivalent) {
      existing.push(spec.name);
      continue;
    }

    await col.createIndex(spec.key, spec.options);
    created.push(spec.name);
  }

  ensuredDbs.add(db);
  return { created, existing };
}
