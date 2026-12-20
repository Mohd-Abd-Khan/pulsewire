import { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import { EmailVerificationOtpDocument } from "../src/models/emailVerificationOtp.model";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import { resolveGoogleAccount } from "../src/services/googleAccount.service";
import { ValidatedGoogleIdentity } from "../src/services/googleOAuth.service";
import { AppError } from "../src/utils/AppError";

function createAccountMongoMock(options?: {
  initialUsers?: UserDocument[];
  initialOtps?: EmailVerificationOtpDocument[];
  simulateRaceDuplicateOnce?: UserDocument;
  failOtpDelete?: boolean;
}) {
  let users = new Map<string, UserDocument>();
  for (const u of options?.initialUsers ?? []) {
    users.set(u._id.toHexString(), { ...u });
  }
  let otps: EmailVerificationOtpDocument[] = (options?.initialOtps ?? []).map(
    (o) => ({ ...o })
  );
  let raceInsertPending = options?.simulateRaceDuplicateOnce;
  let failOtpDelete = options?.failOtpDelete ?? false;

  const db = {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(
            async (filter: { _id?: ObjectId; email?: string; googleId?: string }) => {
              if (filter._id) {
                const u = users.get(filter._id.toHexString());
                return u ? { ...u } : null;
              }
              for (const u of users.values()) {
                if (filter.googleId && u.googleId === filter.googleId) {
                  return { ...u };
                }
                if (filter.email && u.email === filter.email) {
                  return { ...u };
                }
              }
              return null;
            }
          ),
          insertOne: jest.fn(async (doc: UserDocument) => {
            if (raceInsertPending) {
              const racer = raceInsertPending;
              raceInsertPending = undefined;
              users.set(racer._id.toHexString(), { ...racer });
              const err = new Error("E11000 duplicate key") as Error & {
                code?: number;
              };
              err.code = 11000;
              throw err;
            }
            for (const u of users.values()) {
              if (u.email === doc.email) {
                const err = new Error("E11000 email") as Error & {
                  code?: number;
                };
                err.code = 11000;
                throw err;
              }
              if (doc.googleId && u.googleId === doc.googleId) {
                const err = new Error("E11000 googleId") as Error & {
                  code?: number;
                };
                err.code = 11000;
                throw err;
              }
            }
            users.set(doc._id.toHexString(), { ...doc });
            return { acknowledged: true };
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: { _id: ObjectId },
              update: { $set?: Partial<UserDocument> }
            ) => {
              const existing = users.get(filter._id.toHexString());
              if (!existing) return null;
              const nextGoogleId = update.$set?.googleId;
              if (typeof nextGoogleId === "string") {
                for (const u of users.values()) {
                  if (!u._id.equals(existing._id) && u.googleId === nextGoogleId) {
                    const err = new Error("E11000 googleId") as Error & {
                      code?: number;
                    };
                    err.code = 11000;
                    throw err;
                  }
                }
              }
              const updated = { ...existing, ...(update.$set ?? {}) };
              users.set(filter._id.toHexString(), updated);
              return { ...updated };
            }
          ),
        };
      }

      if (name === "email_verification_otps") {
        return {
          deleteOne: jest.fn(
            async (filter: { userId: string; purpose: string }) => {
              if (failOtpDelete) {
                throw new Error("Simulated OTP deletion error");
              }
              const idx = otps.findIndex(
                (o) =>
                  o.userId === filter.userId && o.purpose === filter.purpose
              );
              if (idx === -1) return { deletedCount: 0 };
              otps.splice(idx, 1);
              return { deletedCount: 1 };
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
          const uSnap = new Map(
            Array.from(users.entries()).map(([k, v]) => [k, { ...v }])
          );
          const oSnap = otps.map((o) => ({ ...o }));
          try {
            return await fn();
          } catch (err) {
            users = uSnap;
            otps = oSnap;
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
    getUsers: () => Array.from(users.values()),
    getOtps: () => otps.map((o) => ({ ...o })),
  };
}

describe("Google Account Resolution Service", () => {
  const loginTime = new Date("2026-12-05T10:00:00.000Z");
  const baseIdentity: ValidatedGoogleIdentity = {
    googleId: "google-sub-001",
    email: "reader@example.com",
    emailVerified: true,
    name: "Aarav Google",
    avatarUrl: "https://lh3.googleusercontent.com/a/new-avatar.png",
  };

  it("Case A: signs in existing Google account, preserves user ID, updates lastLoginAt and empty avatar only", async () => {
    const existingId = new ObjectId();
    const existingUser: UserDocument = {
      _id: existingId,
      email: "reader@example.com",
      name: "Custom Name",
      avatarUrl: "https://custom.example.com/avatar.png",
      passwordHash: null,
      authProviders: ["google"],
      googleId: "google-sub-001",
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: new Date("2026-12-01T00:00:00.000Z"),
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    const mongo = createAccountMongoMock({ initialUsers: [existingUser] });
    const resolved = await resolveGoogleAccount(baseIdentity, {
      db: mongo.db,
      client: mongo.client,
      now: () => loginTime,
    });

    expect(resolved._id.equals(existingId)).toBe(true);
    expect(resolved.name).toBe("Custom Name");
    expect(resolved.avatarUrl).toBe("https://custom.example.com/avatar.png");
    expect(resolved.lastLoginAt).toEqual(loginTime);
    expect(mongo.getUsers()).toHaveLength(1);
  });

  it("Case B: links existing verified local account, preserves user ID and passwordHash, and creates no duplicate", async () => {
    const existingId = new ObjectId();
    const existingUser: UserDocument = {
      _id: existingId,
      email: "reader@example.com",
      name: "Local User",
      avatarUrl: null,
      passwordHash: "$2a$12$existingverifiedpasswordhashvalue",
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: new Date("2026-12-01T00:00:00.000Z"),
      updatedAt: new Date("2026-12-01T00:00:00.000Z"),
    };

    const mongo = createAccountMongoMock({ initialUsers: [existingUser] });
    const resolved = await resolveGoogleAccount(baseIdentity, {
      db: mongo.db,
      client: mongo.client,
      now: () => loginTime,
    });

    expect(resolved._id.equals(existingId)).toBe(true);
    expect(resolved.passwordHash).toBe("$2a$12$existingverifiedpasswordhashvalue");
    expect(resolved.authProviders).toEqual(["local", "google"]);
    expect(resolved.googleId).toBe("google-sub-001");
    expect(resolved.avatarUrl).toBe(baseIdentity.avatarUrl);
    expect(resolved.isEmailVerified).toBe(true);
    expect(resolved.lastLoginAt).toEqual(loginTime);
    expect(mongo.getUsers()).toHaveLength(1);
  });

  it("Case C: converts existing unverified local account transactionally to Google-only, clears passwordHash, and deletes pending OTP", async () => {
    const existingId = new ObjectId();
    const existingUser: UserDocument = {
      _id: existingId,
      email: "reader@example.com",
      name: "Unverified Local",
      avatarUrl: null,
      passwordHash: "$2a$12$unverifiedattackerpasswordhash",
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: false,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: new Date("2026-12-04T00:00:00.000Z"),
      updatedAt: new Date("2026-12-04T00:00:00.000Z"),
    };
    const pendingOtp: EmailVerificationOtpDocument = {
      _id: new ObjectId(),
      userId: existingId.toHexString(),
      email: "reader@example.com",
      purpose: "email_verification",
      otpHash: "hmac-hash-pending-otp",
      attemptCount: 1,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: new Date("2026-12-04T00:00:00.000Z"),
      expiresAt: new Date("2026-12-04T00:05:00.000Z"),
      createdAt: new Date("2026-12-04T00:00:00.000Z"),
    };

    const mongo = createAccountMongoMock({
      initialUsers: [existingUser],
      initialOtps: [pendingOtp],
    });
    const resolved = await resolveGoogleAccount(baseIdentity, {
      db: mongo.db,
      client: mongo.client,
      now: () => loginTime,
    });

    expect(resolved._id.equals(existingId)).toBe(true);
    expect(resolved.googleId).toBe("google-sub-001");
    expect(resolved.passwordHash).toBeNull();
    expect(resolved.authProviders).toEqual(["google"]);
    expect(resolved.isEmailVerified).toBe(true);
    expect(resolved.lastLoginAt).toEqual(loginTime);
    expect(mongo.getOtps()).toHaveLength(0);
    expect(mongo.getUsers()).toHaveLength(1);
  });

  it("Case C rollback: rolls back user verification if OTP deletion fails inside transaction", async () => {
    const existingId = new ObjectId();
    const existingUser: UserDocument = {
      _id: existingId,
      email: "reader@example.com",
      name: "Unverified Local",
      avatarUrl: null,
      passwordHash: "$2a$12$unverifiedpasswordhash",
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: false,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };
    const mongo = createAccountMongoMock({
      initialUsers: [existingUser],
      failOtpDelete: true,
    });

    await expect(
      resolveGoogleAccount(baseIdentity, {
        db: mongo.db,
        client: mongo.client,
        now: () => loginTime,
      })
    ).rejects.toMatchObject({ statusCode: 503 });

    const persisted = mongo.getUsers()[0];
    expect(persisted.isEmailVerified).toBe(false);
    expect(persisted.passwordHash).toBe("$2a$12$unverifiedpasswordhash");
    expect(persisted.googleId).toBeNull();
  });

  it("Case D: creates a new verified Google account with default approved preferences", async () => {
    const mongo = createAccountMongoMock();
    const resolved = await resolveGoogleAccount(baseIdentity, {
      db: mongo.db,
      client: mongo.client,
      now: () => loginTime,
    });

    expect(resolved.email).toBe("reader@example.com");
    expect(resolved.googleId).toBe("google-sub-001");
    expect(resolved.passwordHash).toBeNull();
    expect(resolved.authProviders).toEqual(["google"]);
    expect(resolved.isEmailVerified).toBe(true);
    expect(resolved.preferences).toEqual(DEFAULT_USER_PREFERENCES);
    expect(resolved.avatarUrl).toBe(baseIdentity.avatarUrl);
    expect(resolved.lastLoginAt).toEqual(loginTime);
    expect(mongo.getUsers()).toHaveLength(1);
  });

  it("handles concurrent duplicate-key creation race without creating duplicate users", async () => {
    const winnerId = new ObjectId();
    const winnerUser: UserDocument = {
      _id: winnerId,
      email: "reader@example.com",
      name: "Aarav Google",
      avatarUrl: baseIdentity.avatarUrl,
      passwordHash: null,
      authProviders: ["google"],
      googleId: "google-sub-001",
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: new Date("2026-12-05T09:59:59.000Z"),
      createdAt: new Date("2026-12-05T09:59:59.000Z"),
      updatedAt: new Date("2026-12-05T09:59:59.000Z"),
    };

    const mongo = createAccountMongoMock({
      simulateRaceDuplicateOnce: winnerUser,
    });
    const resolved = await resolveGoogleAccount(baseIdentity, {
      db: mongo.db,
      client: mongo.client,
      now: () => loginTime,
    });

    expect(resolved._id.equals(winnerId)).toBe(true);
    expect(resolved.lastLoginAt).toEqual(loginTime);
    expect(mongo.getUsers()).toHaveLength(1);
  });

  it("rejects linking if verified email already belongs to a different Google account", async () => {
    const existingUser: UserDocument = {
      _id: new ObjectId(),
      email: "reader@example.com",
      name: "Existing",
      avatarUrl: null,
      passwordHash: null,
      authProviders: ["google"],
      googleId: "different-google-sub-999",
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const mongo = createAccountMongoMock({ initialUsers: [existingUser] });
    await expect(
      resolveGoogleAccount(baseIdentity, {
        db: mongo.db,
        client: mongo.client,
        now: () => loginTime,
      })
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      resolveGoogleAccount(baseIdentity, {
        db: mongo.db,
        client: mongo.client,
        now: () => loginTime,
      })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});
