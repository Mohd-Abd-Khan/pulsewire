import type { Response } from "express";
import { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import { loadEnvConfig } from "../src/config/env";
import { RefreshTokenDocument } from "../src/models/refreshToken.model";
import { DEFAULT_USER_PREFERENCES, UserDocument } from "../src/models/user.model";
import {
  clearRefreshSessionCookie,
  createRefreshSession,
  revokeAllUserRefreshTokens,
  revokeFamilyByPresentedRefreshToken,
  revokePresentedRefreshToken,
  revokeRefreshTokenFamily,
  rotateRefreshToken,
  verifyStoredRefreshToken,
} from "../src/services/token.service";
import { AppError } from "../src/utils/AppError";
import {
  getRefreshCookieClearOptions,
  REFRESH_COOKIE_NAME,
} from "../src/utils/authCookies";
import { hashRefreshToken, signRefreshToken } from "../src/utils/jwt";

function createTransactionalMongoMock(initialUsers: UserDocument[]) {
  const users = new Map<string, UserDocument>();
  for (const u of initialUsers) {
    users.set(u._id.toHexString(), u);
  }
  let refreshTokens: RefreshTokenDocument[] = [];
  let commitCount = 0;
  let abortCount = 0;
  let failNextInsert = false;
  let simulateStandaloneNoTransactions = false;

  const matchesRefreshFilter = (
    doc: RefreshTokenDocument,
    filter: Record<string, unknown>
  ): boolean => {
    for (const [key, value] of Object.entries(filter)) {
      if (key === "_id") {
        if (!doc._id.equals(value as ObjectId)) return false;
      } else if (key === "expiresAt" && typeof value === "object" && value !== null) {
        const gt = (value as { $gt?: Date }).$gt;
        if (gt && !(doc.expiresAt.getTime() > gt.getTime())) return false;
      } else if (value === null) {
        if ((doc as unknown as Record<string, unknown>)[key] !== null) return false;
      } else if ((doc as unknown as Record<string, unknown>)[key] !== value) {
        return false;
      }
    }
    return true;
  };

  const db = {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
            if (!filter._id) return null;
            return users.get(filter._id.toHexString()) ?? null;
          }),
        };
      }
      if (name === "refresh_tokens") {
        return {
          insertOne: jest.fn(async (doc: RefreshTokenDocument) => {
            if (failNextInsert) {
              failNextInsert = false;
              throw new Error("Simulated DB insert failure");
            }
            refreshTokens.push({ ...doc });
            return { acknowledged: true };
          }),
          findOne: jest.fn(async (filter: Record<string, unknown>) => {
            const found = refreshTokens.find((d) => matchesRefreshFilter(d, filter));
            return found ? { ...found } : null;
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: { $set?: Partial<RefreshTokenDocument> }
            ) => {
              const idx = refreshTokens.findIndex((d) =>
                matchesRefreshFilter(d, filter)
              );
              if (idx === -1) return null;
              refreshTokens[idx] = {
                ...refreshTokens[idx],
                ...(update.$set ?? {}),
              };
              return { ...refreshTokens[idx] };
            }
          ),
          updateMany: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: { $set?: Partial<RefreshTokenDocument> }
            ) => {
              let modifiedCount = 0;
              refreshTokens = refreshTokens.map((d) => {
                if (matchesRefreshFilter(d, filter)) {
                  modifiedCount += 1;
                  return { ...d, ...(update.$set ?? {}) };
                }
                return d;
              });
              return { modifiedCount };
            }
          ),
        };
      }
      throw new Error(`Unexpected collection: ${name}`);
    }),
  } as unknown as Db;

  const client = {
    startSession: jest.fn(() => {
      const session = {
        withTransaction: jest.fn(async (fn: () => Promise<unknown>) => {
          if (simulateStandaloneNoTransactions) {
            const err = new Error(
              "Transaction numbers are only allowed on a replica set member or mongos"
            ) as Error & { code?: number };
            err.code = 20;
            throw err;
          }
          const snapshot = refreshTokens.map((d) => ({ ...d }));
          try {
            const result = await fn();
            commitCount += 1;
            return result;
          } catch (err) {
            refreshTokens = snapshot;
            abortCount += 1;
            throw err;
          }
        }),
        endSession: jest.fn(async () => undefined),
      } as unknown as ClientSession;
      return session;
    }),
  } as unknown as MongoClient;

  return {
    db,
    client,
    getRefreshTokens: () => refreshTokens.map((d) => ({ ...d })),
    getTxCounts: () => ({ commitCount, abortCount }),
    setFailNextInsert: (flag: boolean) => {
      failNextInsert = flag;
    },
    setStandaloneMode: (flag: boolean) => {
      simulateStandaloneNoTransactions = flag;
    },
  };
}

describe("Refresh Token Lifecycle, Transactional Rotation, Reuse Detection & Logout Services", () => {
  const config = loadEnvConfig({
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
    JWT_REFRESH_EXPIRES_DAYS: "7",
  });

  const user1: UserDocument = {
    _id: new ObjectId("6751abc1234567890abcdef1"),
    email: "user1@example.com",
    name: "User One",
    avatarUrl: null,
    passwordHash: "$2b$12$hash",
    authProviders: ["local"],
    googleId: null,
    isEmailVerified: true,
    preferences: { ...DEFAULT_USER_PREFERENCES },
    lastLoginAt: null,
    createdAt: new Date("2026-12-05T10:00:00.000Z"),
    updatedAt: new Date("2026-12-05T10:00:00.000Z"),
  };

  const user2: UserDocument = {
    ...user1,
    _id: new ObjectId("6751abc1234567890abcdef2"),
    email: "user2@example.com",
    name: "User Two",
  };

  afterEach(() => {
    jest.useRealTimers();
  });

  it("creates, verifies, and rotates refresh tokens atomically while storing hashes only", async () => {
    let now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createTransactionalMongoMock([user1]);
    const deps = { db: mongo.db, client: mongo.client, config, now: () => now };

    const initial = await createRefreshSession({ user: user1 }, deps);
    const storedAfterCreate = mongo.getRefreshTokens();
    expect(storedAfterCreate).toHaveLength(1);
    expect(storedAfterCreate[0].tokenHash).toBe(
      hashRefreshToken(initial.rawRefreshToken)
    );
    expect(JSON.stringify(storedAfterCreate)).not.toContain(
      initial.rawRefreshToken
    );

    const verified = await verifyStoredRefreshToken(initial.rawRefreshToken, deps);
    expect(verified.user.email).toBe("user1@example.com");

    now = new Date("2026-12-05T10:20:00.000Z");
    const rotated = await rotateRefreshToken(
      { rawRefreshToken: initial.rawRefreshToken, userAgent: "Jest", ipAddress: "127.0.0.1" },
      deps
    );

    expect(rotated.familyId).toBe(initial.familyId);
    expect(rotated.rawRefreshToken).not.toBe(initial.rawRefreshToken);
    expect(rotated.accessToken).toBeTruthy();
    expect(rotated.user).not.toHaveProperty("passwordHash");
    expect(mongo.getTxCounts()).toEqual({ commitCount: 1, abortCount: 0 });

    const docs = mongo.getRefreshTokens();
    expect(docs).toHaveLength(2);
    expect(docs[0].revokedReason).toBe("rotated");
    expect(docs[0].replacedByTokenHash).toBe(
      hashRefreshToken(rotated.rawRefreshToken)
    );
    expect(docs[1].revokedAt).toBeNull();
    expect(docs[1].familyId).toBe(initial.familyId);
  });

  it("detects refresh token reuse, commits family revocation, and leaves unrelated families untouched", async () => {
    const mongo = createTransactionalMongoMock([user1, user2]);
    const deps = { db: mongo.db, client: mongo.client, config };

    const sessionA = await createRefreshSession({ user: user1 }, deps);
    const sessionB = await createRefreshSession({ user: user1 }, deps); // other device
    const sessionUser2 = await createRefreshSession({ user: user2 }, deps);

    // Normal rotation on sessionA -> R1 issued, R0 marked rotated
    const rotatedA = await rotateRefreshToken(
      { rawRefreshToken: sessionA.rawRefreshToken },
      deps
    );

    // Replay R0 (already rotated) -> reuse detection must revoke ALL active tokens in sessionA family & COMMIT
    await expect(
      rotateRefreshToken({ rawRefreshToken: sessionA.rawRefreshToken }, deps)
    ).rejects.toThrow(/reuse/i);

    // Both rotation and reuse-detection transactions committed cleanly
    expect(mongo.getTxCounts()).toEqual({ commitCount: 2, abortCount: 0 });

    const allDocs = mongo.getRefreshTokens();
    const famADocs = allDocs.filter((d) => d.familyId === sessionA.familyId);
    expect(famADocs).toHaveLength(2);
    expect(famADocs.every((d) => d.revokedAt !== null)).toBe(true);
    expect(famADocs[1].revokedReason).toBe("reuse_detected");

    // Unrelated families (user1 sessionB and user2) stay active
    const famBDoc = allDocs.find((d) => d.familyId === sessionB.familyId);
    const user2Doc = allDocs.find((d) => d.familyId === sessionUser2.familyId);
    expect(famBDoc?.revokedAt).toBeNull();
    expect(user2Doc?.revokedAt).toBeNull();

    // Even rotatedA's new token is now rejected
    await expect(
      verifyStoredRefreshToken(rotatedA.rawRefreshToken, deps)
    ).rejects.toBeInstanceOf(AppError);
  });

  it("aborts transaction on insertion failure so previous refresh token remains active", async () => {
    const mongo = createTransactionalMongoMock([user1]);
    const deps = { db: mongo.db, client: mongo.client, config };

    const session = await createRefreshSession({ user: user1 }, deps);
    mongo.setFailNextInsert(true);

    await expect(
      rotateRefreshToken({ rawRefreshToken: session.rawRefreshToken }, deps)
    ).rejects.toBeInstanceOf(AppError);

    expect(mongo.getTxCounts()).toEqual({ commitCount: 0, abortCount: 1 });
    const docs = mongo.getRefreshTokens();
    expect(docs).toHaveLength(1);
    expect(docs[0].revokedAt).toBeNull();
  });

  it("fails safely without non-atomic fallback when MongoDB transactions are unavailable", async () => {
    const mongo = createTransactionalMongoMock([user1]);
    const deps = { db: mongo.db, client: mongo.client, config };

    const session = await createRefreshSession({ user: user1 }, deps);
    mongo.setStandaloneMode(true);

    await expect(
      rotateRefreshToken({ rawRefreshToken: session.rawRefreshToken }, deps)
    ).rejects.toMatchObject({ statusCode: 503 });

    const docs = mongo.getRefreshTokens();
    expect(docs).toHaveLength(1);
    expect(docs[0].revokedAt).toBeNull();
  });

  it("rejects invalid, expired, and already revoked refresh tokens", async () => {
    jest.useFakeTimers();
    const baseTime = new Date("2026-12-05T10:00:00.000Z");
    jest.setSystemTime(baseTime);

    const mongo = createTransactionalMongoMock([user1]);
    const deps = {
      db: mongo.db,
      client: mongo.client,
      config,
      now: () => new Date(),
    };

    await expect(
      verifyStoredRefreshToken("not-a-jwt", deps)
    ).rejects.toBeInstanceOf(AppError);

    const unpersisted = signRefreshToken(
      { userId: user1._id.toHexString(), familyId: "unknown-fam" },
      config
    );
    await expect(verifyStoredRefreshToken(unpersisted, deps)).rejects.toBeInstanceOf(
      AppError
    );

    const session = await createRefreshSession({ user: user1 }, deps);
    await revokePresentedRefreshToken(session.rawRefreshToken, "logout", deps);
    await expect(
      verifyStoredRefreshToken(session.rawRefreshToken, deps)
    ).rejects.toBeInstanceOf(AppError);

    const session2 = await createRefreshSession({ user: user1 }, deps);
    jest.advanceTimersByTime(8 * 24 * 60 * 60 * 1000);
    await expect(
      verifyStoredRefreshToken(session2.rawRefreshToken, deps)
    ).rejects.toBeInstanceOf(AppError);
  });

  it("supports single-token, family, and user-wide revocation safely and clears cookies", async () => {
    const mongo = createTransactionalMongoMock([user1, user2]);
    const deps = { db: mongo.db, client: mongo.client, config };

    const s1 = await createRefreshSession({ user: user1 }, deps);
    const s2 = await createRefreshSession({ user: user1 }, deps);
    const s3 = await createRefreshSession({ user: user1 }, deps);
    const otherUserSession = await createRefreshSession({ user: user2 }, deps);

    // 1. Revoke single token safely & idempotently
    expect(
      await revokePresentedRefreshToken(s1.rawRefreshToken, "logout", deps)
    ).toEqual({ revoked: true });
    expect(
      await revokePresentedRefreshToken(s1.rawRefreshToken, "logout", deps)
    ).toEqual({ revoked: false });
    expect(await revokePresentedRefreshToken(undefined, "logout", deps)).toEqual(
      { revoked: false }
    );

    // 2. Revoke family by presented token or familyId
    expect(
      await revokeFamilyByPresentedRefreshToken(
        s2.rawRefreshToken,
        "logout",
        deps
      )
    ).toBe(1);
    expect(
      await revokeRefreshTokenFamily(
        user1._id.toHexString(),
        s2.familyId,
        "logout",
        deps
      )
    ).toBe(0);

    // 3. Revoke all remaining active tokens for user1 (only s3 remains active for user1)
    expect(
      await revokeAllUserRefreshTokens(
        user1._id.toHexString(),
        "password_changed",
        deps
      )
    ).toBe(1);

    // user2 remains untouched
    const otherDoc = mongo
      .getRefreshTokens()
      .find((d) => d.familyId === otherUserSession.familyId);
    expect(otherDoc?.revokedAt).toBeNull();
    expect(s3.familyId).not.toBe(otherUserSession.familyId);

    // 4. Clear cookie using approved options
    const clearCookieMock = jest.fn();
    const mockRes = { clearCookie: clearCookieMock } as unknown as Response;
    clearRefreshSessionCookie(mockRes, config);
    expect(clearCookieMock).toHaveBeenCalledWith(
      REFRESH_COOKIE_NAME,
      getRefreshCookieClearOptions(config)
    );
  });
});
