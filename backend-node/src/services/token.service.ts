import crypto from "crypto";
import type { Response } from "express";
import type { ClientSession, Db, MongoClient } from "mongodb";
import { getDatabase, getMongoClient } from "../config/database";
import { EnvConfig, loadEnvConfig } from "../config/env";
import {
  RefreshTokenDocument,
  RefreshTokenRevokedReason,
} from "../models/refreshToken.model";
import { PublicUser, toPublicUser, UserDocument } from "../models/user.model";
import {
  createRefreshToken,
  findRefreshTokenByHash,
  revokeActiveTokensForUser,
  revokeActiveTokensInFamily,
  revokeRefreshTokenById,
  revokeRefreshTokenConditionally,
} from "../repositories/refreshToken.repository";
import { findUserById } from "../repositories/user.repository";
import { AppError } from "../utils/AppError";
import { clearRefreshTokenCookie } from "../utils/authCookies";
import {
  hashRefreshToken,
  signRefreshToken,
  verifyRefreshToken,
} from "../utils/jwt";
import {
  isUserEligibleToAuthenticate,
  issueAccessTokenForUser,
} from "./jwt.service";

export interface TokenServiceDeps {
  db?: Db;
  client?: MongoClient;
  config?: EnvConfig;
  now?: () => Date;
}

export interface CreateRefreshSessionInput {
  user: UserDocument;
  familyId?: string;
  userAgent?: string | null;
  ipAddress?: string | null;
}

export interface CreatedRefreshSession {
  rawRefreshToken: string;
  familyId: string;
  expiresAt: Date;
  record: RefreshTokenDocument;
}

export interface VerifiedRefreshSession {
  user: UserDocument;
  tokenRecord: RefreshTokenDocument;
}

export interface RotatedRefreshSession {
  accessToken: string;
  expiresIn: number;
  rawRefreshToken: string;
  familyId: string;
  user: PublicUser;
}

type TransactionOutcome =
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "ineligible" }
  | { status: "reuse_detected" }
  | {
      status: "rotated";
      user: UserDocument;
      rawRefreshToken: string;
      familyId: string;
      accessToken: string;
      expiresIn: number;
    };

function isTransactionUnsupportedError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = (err as { code?: number }).code;
  const message = (err as { message?: string }).message ?? "";
  return (
    code === 20 ||
    message.includes("Transaction numbers are only allowed") ||
    message.includes("transactions are not supported")
  );
}

async function runInTransaction<T>(
  deps: TokenServiceDeps | undefined,
  work: (db: Db, session: ClientSession) => Promise<T>
): Promise<T> {
  const client = deps?.client ?? (await getMongoClient());
  const db = deps?.db ?? (await getDatabase());
  const session = client.startSession();

  try {
    return await session.withTransaction(async () => work(db, session));
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (isTransactionUnsupportedError(err)) {
      throw new AppError(
        "Database transactions are required for token rotation and are currently unavailable.",
        503,
        false
      );
    }
    throw new AppError(
      "Unable to complete authentication session update.",
      503,
      false
    );
  } finally {
    await session.endSession();
  }
}

export async function createRefreshSession(
  input: CreateRefreshSessionInput,
  deps?: TokenServiceDeps
): Promise<CreatedRefreshSession> {
  const config = deps?.config ?? loadEnvConfig();
  if (!isUserEligibleToAuthenticate(input.user)) {
    throw new AppError("User is not eligible to authenticate.", 403);
  }

  const now = deps?.now ? deps.now() : new Date();
  const userId = input.user._id.toHexString();
  const familyId = input.familyId ?? crypto.randomUUID();
  const rawRefreshToken = signRefreshToken({ userId, familyId }, config);
  const tokenHash = hashRefreshToken(rawRefreshToken);
  const expiresAt = new Date(
    now.getTime() + config.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000
  );

  const db = deps?.db ?? (await getDatabase());
  const record = await createRefreshToken(
    {
      userId,
      familyId,
      tokenHash,
      expiresAt,
      userAgent: input.userAgent ?? null,
      ipAddress: input.ipAddress ?? null,
    },
    { db }
  );

  return {
    rawRefreshToken,
    familyId,
    expiresAt,
    record,
  };
}

export async function verifyStoredRefreshToken(
  rawRefreshToken: string,
  deps?: TokenServiceDeps
): Promise<VerifiedRefreshSession> {
  const config = deps?.config ?? loadEnvConfig();
  const now = deps?.now ? deps.now() : new Date();
  const verified = verifyRefreshToken(rawRefreshToken, config);
  const tokenHash = hashRefreshToken(rawRefreshToken);

  const db = deps?.db ?? (await getDatabase());
  const tokenRecord = await findRefreshTokenByHash(tokenHash, { db });

  if (
    !tokenRecord ||
    tokenRecord.userId !== verified.userId ||
    tokenRecord.familyId !== verified.familyId
  ) {
    throw new AppError("Invalid refresh token.", 401);
  }

  if (tokenRecord.revokedAt !== null) {
    throw new AppError("Refresh token has been revoked.", 401);
  }

  if (tokenRecord.expiresAt.getTime() <= now.getTime()) {
    throw new AppError("Refresh token has expired.", 401);
  }

  const user = await findUserById(tokenRecord.userId, { db });
  if (!user || !isUserEligibleToAuthenticate(user)) {
    throw new AppError("Invalid authentication session.", 401);
  }

  return { user, tokenRecord };
}

/**
 * Atomically validates and rotates a refresh token inside a MongoDB transaction.
 * If a revoked/replaced token is reused, commits family-wide revocation before
 * throwing an authentication error.
 */
export async function rotateRefreshToken(
  params: {
    rawRefreshToken: string;
    userAgent?: string | null;
    ipAddress?: string | null;
  },
  deps?: TokenServiceDeps
): Promise<RotatedRefreshSession> {
  const config = deps?.config ?? loadEnvConfig();
  const now = deps?.now ? deps.now() : new Date();
  const verified = verifyRefreshToken(params.rawRefreshToken, config);
  const presentedHash = hashRefreshToken(params.rawRefreshToken);

  const outcome = await runInTransaction<TransactionOutcome>(
    deps,
    async (db, session) => {
      const stored = await findRefreshTokenByHash(presentedHash, {
        db,
        session,
      });

      if (
        !stored ||
        stored.userId !== verified.userId ||
        stored.familyId !== verified.familyId
      ) {
        return { status: "not_found" };
      }

      // Reuse detection: revoke all active tokens in this family and let transaction COMMIT
      if (stored.revokedAt !== null) {
        await revokeActiveTokensInFamily(
          stored.userId,
          stored.familyId,
          "reuse_detected",
          { db, session }
        );
        return { status: "reuse_detected" };
      }

      if (stored.expiresAt.getTime() <= now.getTime()) {
        return { status: "expired" };
      }

      const user = await findUserById(stored.userId, { db, session });
      if (!user || !isUserEligibleToAuthenticate(user)) {
        return { status: "ineligible" };
      }

      const nextRawRefreshToken = signRefreshToken(
        { userId: stored.userId, familyId: stored.familyId },
        config
      );
      const nextHash = hashRefreshToken(nextRawRefreshToken);
      const nextExpiresAt = new Date(
        now.getTime() + config.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000
      );

      const revokedCurrent = await revokeRefreshTokenConditionally(
        stored._id,
        {
          revokedAt: now,
          revokedReason: "rotated",
          replacedByTokenHash: nextHash,
          now,
        },
        { db, session }
      );

      // Concurrent rotation race or already-revoked token -> revoke family & commit
      if (!revokedCurrent) {
        await revokeActiveTokensInFamily(
          stored.userId,
          stored.familyId,
          "reuse_detected",
          { db, session }
        );
        return { status: "reuse_detected" };
      }

      await createRefreshToken(
        {
          userId: stored.userId,
          familyId: stored.familyId,
          tokenHash: nextHash,
          expiresAt: nextExpiresAt,
          userAgent: params.userAgent ?? null,
          ipAddress: params.ipAddress ?? null,
        },
        { db, session }
      );

      const issued = issueAccessTokenForUser(user, config);
      return {
        status: "rotated",
        user,
        rawRefreshToken: nextRawRefreshToken,
        familyId: stored.familyId,
        accessToken: issued.accessToken,
        expiresIn: issued.expiresIn,
      };
    }
  );

  if (outcome.status === "reuse_detected") {
    throw new AppError(
      "Session invalidated due to token reuse. Please sign in again.",
      401
    );
  }
  if (outcome.status === "expired") {
    throw new AppError("Refresh token has expired.", 401);
  }
  if (outcome.status === "not_found" || outcome.status === "ineligible") {
    throw new AppError("Invalid authentication session.", 401);
  }

  return {
    accessToken: outcome.accessToken,
    expiresIn: outcome.expiresIn,
    rawRefreshToken: outcome.rawRefreshToken,
    familyId: outcome.familyId,
    user: toPublicUser(outcome.user),
  };
}

export async function revokePresentedRefreshToken(
  rawRefreshToken: string | undefined,
  reason: RefreshTokenRevokedReason = "logout",
  deps?: TokenServiceDeps
): Promise<{ revoked: boolean }> {
  if (typeof rawRefreshToken !== "string" || rawRefreshToken.trim().length === 0) {
    return { revoked: false };
  }

  try {
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const db = deps?.db ?? (await getDatabase());
    const stored = await findRefreshTokenByHash(tokenHash, { db });
    if (!stored || stored.revokedAt !== null) {
      return { revoked: false };
    }
    const updated = await revokeRefreshTokenById(stored._id, reason, null, {
      db,
    });
    return { revoked: updated !== null };
  } catch {
    return { revoked: false };
  }
}

export async function revokeRefreshTokenFamily(
  userId: string,
  familyId: string,
  reason: RefreshTokenRevokedReason = "logout",
  deps?: TokenServiceDeps
): Promise<number> {
  if (!userId || !familyId) {
    return 0;
  }
  const db = deps?.db ?? (await getDatabase());
  return revokeActiveTokensInFamily(userId, familyId, reason, { db });
}

export async function revokeFamilyByPresentedRefreshToken(
  rawRefreshToken: string | undefined,
  reason: RefreshTokenRevokedReason = "logout",
  deps?: TokenServiceDeps
): Promise<number> {
  if (typeof rawRefreshToken !== "string" || rawRefreshToken.trim().length === 0) {
    return 0;
  }

  try {
    const tokenHash = hashRefreshToken(rawRefreshToken);
    const db = deps?.db ?? (await getDatabase());
    const stored = await findRefreshTokenByHash(tokenHash, { db });
    if (!stored) {
      return 0;
    }
    return revokeActiveTokensInFamily(stored.userId, stored.familyId, reason, {
      db,
    });
  } catch {
    return 0;
  }
}

export async function revokeAllUserRefreshTokens(
  userId: string,
  reason: RefreshTokenRevokedReason = "logout",
  deps?: TokenServiceDeps
): Promise<number> {
  if (!userId) {
    return 0;
  }
  const db = deps?.db ?? (await getDatabase());
  return revokeActiveTokensForUser(userId, reason, { db });
}

export function clearRefreshSessionCookie(
  res: Response,
  config?: EnvConfig
): void {
  clearRefreshTokenCookie(res, config);
}
