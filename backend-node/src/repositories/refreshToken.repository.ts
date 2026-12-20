import { ClientSession, Db, ObjectId } from "mongodb";
import { getDatabase } from "../config/database";
import {
  REFRESH_TOKENS_COLLECTION,
  RefreshTokenDocument,
  RefreshTokenRevokedReason,
} from "../models/refreshToken.model";

export interface RefreshTokenRepositoryOptions {
  db?: Db;
  session?: ClientSession;
}

export interface CreateRefreshTokenInput {
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface ConditionalRevokeInput {
  revokedAt?: Date;
  revokedReason: RefreshTokenRevokedReason;
  replacedByTokenHash?: string | null;
  now?: Date;
}

async function resolveDb(options?: RefreshTokenRepositoryOptions): Promise<Db> {
  return options?.db ?? getDatabase();
}

function parseObjectId(tokenId: string | ObjectId): ObjectId | null {
  if (tokenId instanceof ObjectId) {
    return tokenId;
  }
  if (typeof tokenId !== "string" || !ObjectId.isValid(tokenId)) {
    return null;
  }
  return new ObjectId(tokenId);
}

export async function createRefreshToken(
  input: CreateRefreshTokenInput,
  options?: RefreshTokenRepositoryOptions
): Promise<RefreshTokenDocument> {
  const db = await resolveDb(options);
  const doc: RefreshTokenDocument = {
    _id: new ObjectId(),
    userId: input.userId,
    familyId: input.familyId,
    tokenHash: input.tokenHash,
    expiresAt: input.expiresAt,
    revokedAt: null,
    revokedReason: null,
    replacedByTokenHash: null,
    userAgent: input.userAgent ? input.userAgent.slice(0, 256) : null,
    ipAddress: input.ipAddress ?? null,
    createdAt: new Date(),
  };

  await db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .insertOne(
      doc,
      options?.session ? { session: options.session } : undefined
    );

  return doc;
}

export async function findRefreshTokenByHash(
  tokenHash: string,
  options?: RefreshTokenRepositoryOptions
): Promise<RefreshTokenDocument | null> {
  if (typeof tokenHash !== "string" || tokenHash.trim().length === 0) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .findOne(
      { tokenHash },
      options?.session ? { session: options.session } : undefined
    );
}

export async function findRefreshTokensByUserAndFamily(
  userId: string,
  familyId: string,
  options?: RefreshTokenRepositoryOptions
): Promise<RefreshTokenDocument[]> {
  const db = await resolveDb(options);
  return db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .find(
      { userId, familyId },
      options?.session ? { session: options.session } : undefined
    )
    .toArray();
}

export async function revokeRefreshTokenConditionally(
  tokenId: string | ObjectId,
  params: ConditionalRevokeInput,
  options?: RefreshTokenRepositoryOptions
): Promise<RefreshTokenDocument | null> {
  const objectId = parseObjectId(tokenId);
  if (!objectId) {
    return null;
  }
  const db = await resolveDb(options);
  const now = params.now ?? new Date();
  const revokedAt = params.revokedAt ?? now;

  return db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .findOneAndUpdate(
      {
        _id: objectId,
        revokedAt: null,
        expiresAt: { $gt: now },
      },
      {
        $set: {
          revokedAt,
          revokedReason: params.revokedReason,
          replacedByTokenHash: params.replacedByTokenHash ?? null,
        },
      },
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function revokeRefreshTokenById(
  tokenId: string | ObjectId,
  reason: RefreshTokenRevokedReason,
  replacedByTokenHash: string | null = null,
  options?: RefreshTokenRepositoryOptions
): Promise<RefreshTokenDocument | null> {
  const objectId = parseObjectId(tokenId);
  if (!objectId) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .findOneAndUpdate(
      { _id: objectId, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revokedReason: reason,
          replacedByTokenHash,
        },
      },
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function revokeActiveTokensInFamily(
  userId: string,
  familyId: string,
  reason: RefreshTokenRevokedReason,
  options?: RefreshTokenRepositoryOptions
): Promise<number> {
  const db = await resolveDb(options);
  const result = await db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .updateMany(
      { userId, familyId, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revokedReason: reason,
        },
      },
      options?.session ? { session: options.session } : undefined
    );

  return result.modifiedCount;
}

export async function revokeActiveTokensForUser(
  userId: string,
  reason: RefreshTokenRevokedReason,
  options?: RefreshTokenRepositoryOptions
): Promise<number> {
  const db = await resolveDb(options);
  const result = await db
    .collection<RefreshTokenDocument>(REFRESH_TOKENS_COLLECTION)
    .updateMany(
      { userId, revokedAt: null },
      {
        $set: {
          revokedAt: new Date(),
          revokedReason: reason,
        },
      },
      options?.session ? { session: options.session } : undefined
    );

  return result.modifiedCount;
}
