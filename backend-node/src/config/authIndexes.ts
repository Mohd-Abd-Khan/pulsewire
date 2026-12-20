import type { CreateIndexesOptions, Db, IndexDescriptionInfo, IndexSpecification } from "mongodb";
import { EMAIL_VERIFICATION_OTPS_COLLECTION } from "../models/emailVerificationOtp.model";
import { REFRESH_TOKENS_COLLECTION } from "../models/refreshToken.model";
import { USERS_COLLECTION } from "../models/user.model";
import { AppError } from "../utils/AppError";

export interface AuthIndexSpec {
  collection: string;
  name: string;
  key: IndexSpecification;
  options: CreateIndexesOptions;
}

export interface AuthIndexBootstrapResult {
  created: string[];
  existing: string[];
}

export const AUTH_INDEX_SPECS: readonly AuthIndexSpec[] = [
  // users
  {
    collection: USERS_COLLECTION,
    name: "uniq_user_email",
    key: { email: 1 },
    options: { name: "uniq_user_email", unique: true },
  },
  {
    collection: USERS_COLLECTION,
    name: "uniq_user_google_id",
    key: { googleId: 1 },
    options: {
      name: "uniq_user_google_id",
      unique: true,
      partialFilterExpression: { googleId: { $type: "string" } },
    },
  },

  // refresh_tokens
  {
    collection: REFRESH_TOKENS_COLLECTION,
    name: "uniq_refresh_token_hash",
    key: { tokenHash: 1 },
    options: { name: "uniq_refresh_token_hash", unique: true },
  },
  {
    collection: REFRESH_TOKENS_COLLECTION,
    name: "idx_refresh_user_family",
    key: { userId: 1, familyId: 1 },
    options: { name: "idx_refresh_user_family" },
  },
  {
    collection: REFRESH_TOKENS_COLLECTION,
    name: "ttl_refresh_expires_at",
    key: { expiresAt: 1 },
    options: { name: "ttl_refresh_expires_at", expireAfterSeconds: 0 },
  },

  // email_verification_otps
  {
    collection: EMAIL_VERIFICATION_OTPS_COLLECTION,
    name: "uniq_active_otp_user_purpose",
    key: { userId: 1, purpose: 1 },
    options: { name: "uniq_active_otp_user_purpose", unique: true },
  },
  {
    collection: EMAIL_VERIFICATION_OTPS_COLLECTION,
    name: "idx_otp_email",
    key: { email: 1, purpose: 1 },
    options: { name: "idx_otp_email" },
  },
  {
    collection: EMAIL_VERIFICATION_OTPS_COLLECTION,
    name: "ttl_otp_expires_at",
    key: { expiresAt: 1 },
    options: { name: "ttl_otp_expires_at", expireAfterSeconds: 0 },
  },
];

function isNamespaceNotFoundError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = (err as { code?: number; codeName?: string }).code;
  const codeName = (err as { code?: number; codeName?: string }).codeName;
  return code === 26 || codeName === "NamespaceNotFound";
}

function stableEquals(a: unknown, b: unknown): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function indexMatchesSpec(
  existing: IndexDescriptionInfo,
  spec: AuthIndexSpec
): boolean {
  if (!stableEquals(existing.key, spec.key)) {
    return false;
  }
  if (Boolean(existing.unique) !== Boolean(spec.options.unique)) {
    return false;
  }
  if (
    spec.options.expireAfterSeconds !== undefined &&
    existing.expireAfterSeconds !== spec.options.expireAfterSeconds
  ) {
    return false;
  }
  if (
    spec.options.partialFilterExpression !== undefined &&
    !stableEquals(
      existing.partialFilterExpression,
      spec.options.partialFilterExpression
    )
  ) {
    return false;
  }
  return true;
}

/**
 * Idempotently initializes indexes for auth collections only
 * (`users`, `refresh_tokens`, `email_verification_otps`).
 * Does NOT alter `bookmarks` or `reading_history`.
 * Never silently drops or recreates conflicting indexes.
 */
export async function ensureAuthIndexes(
  db: Db
): Promise<AuthIndexBootstrapResult> {
  const created: string[] = [];
  const existing: string[] = [];

  const specsByCollection = new Map<string, AuthIndexSpec[]>();
  for (const spec of AUTH_INDEX_SPECS) {
    const list = specsByCollection.get(spec.collection) ?? [];
    list.push(spec);
    specsByCollection.set(spec.collection, list);
  }

  for (const [collectionName, specs] of specsByCollection.entries()) {
    const collection = db.collection(collectionName);
    let currentIndexes: IndexDescriptionInfo[] = [];

    try {
      currentIndexes = await collection.indexes();
    } catch (err) {
      if (!isNamespaceNotFoundError(err)) {
        throw new AppError(
          `Failed to inspect existing indexes for collection "${collectionName}".`,
          500,
          false
        );
      }
      currentIndexes = [];
    }

    const existingByName = new Map<string, IndexDescriptionInfo>();
    for (const idx of currentIndexes) {
      if (idx.name) {
        existingByName.set(idx.name, idx);
      }
    }

    for (const spec of specs) {
      const found = existingByName.get(spec.name);
      if (found) {
        if (!indexMatchesSpec(found, spec)) {
          throw new AppError(
            `Index conflict on "${collectionName}.${spec.name}": existing definition does not match expected specification.`,
            500,
            false
          );
        }
        existing.push(`${collectionName}.${spec.name}`);
        continue;
      }

      try {
        await collection.createIndex(spec.key, spec.options);
        created.push(`${collectionName}.${spec.name}`);
      } catch (err) {
        const mongoCode = (err as { code?: number })?.code;
        if (mongoCode === 11000) {
          throw new AppError(
            `Cannot create unique index "${collectionName}.${spec.name}" due to existing duplicate data.`,
            409,
            false
          );
        }
        throw new AppError(
          `Failed to create index "${collectionName}.${spec.name}".`,
          500,
          false
        );
      }
    }
  }

  return { created, existing };
}
