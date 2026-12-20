import { ClientSession, Db, ObjectId } from "mongodb";
import {
  DEFAULT_USER_PREFERENCES,
  normalizeEmail,
  toPublicUser,
  UserDocument,
} from "../src/models/user.model";
import {
  deleteOtpById,
  deleteOtpByUserAndPurpose,
  findOtpByEmailAndPurpose,
  findOtpByUserAndPurpose,
  incrementOtpAttemptCount,
  upsertOtp,
} from "../src/repositories/otp.repository";
import {
  createRefreshToken,
  findRefreshTokenByHash,
  findRefreshTokensByUserAndFamily,
  revokeActiveTokensInFamily,
  revokeRefreshTokenById,
  revokeRefreshTokenConditionally,
} from "../src/repositories/refreshToken.repository";
import {
  createUser,
  findPublicUserById,
  findUserByEmail,
  findUserByGoogleId,
  findUserById,
  updateUserById,
  updateUserPreferencesById,
} from "../src/repositories/user.repository";
import { AppError } from "../src/utils/AppError";

describe("Auth Repositories & Public User Projection (Mocked MongoDB)", () => {
  function createCollectionMock() {
    return {
      findOne: jest.fn(),
      insertOne: jest.fn(async () => ({ acknowledged: true })),
      findOneAndUpdate: jest.fn(),
      updateMany: jest.fn(async () => ({ modifiedCount: 2 })),
      deleteOne: jest.fn(async () => ({ deletedCount: 1 })),
      find: jest.fn(() => ({
        toArray: jest.fn(async () => []),
      })),
    };
  }

  function createDbMock() {
    const collections = new Map<string, ReturnType<typeof createCollectionMock>>();
    const getCollection = (name: string) => {
      if (!collections.has(name)) {
        collections.set(name, createCollectionMock());
      }
      return collections.get(name)!;
    };
    const db = {
      collection: jest.fn((name: string) => getCollection(name)),
    } as unknown as Db;

    return { db, collections, getCollection };
  }

  const fakeSession = { id: "mock-session" } as unknown as ClientSession;

  describe("Public User Projection (toPublicUser)", () => {
    it("whitelists approved fields and never exposes passwordHash, googleId, or extra fields", () => {
      const now = new Date("2026-12-05T10:00:00.000Z");
      const oid = new ObjectId();
      const doc = {
        _id: oid,
        email: "aarav@example.com",
        name: "Aarav",
        avatarUrl: null,
        passwordHash: "$2b$12$secretHashNeverExpose",
        authProviders: ["local", "google"],
        googleId: "google-sub-secret-999",
        isEmailVerified: true,
        preferences: {
          ...DEFAULT_USER_PREFERENCES,
          preferredTopics: ["ai"],
        },
        lastLoginAt: now,
        createdAt: now,
        updatedAt: now,
        internalSecretNote: "must-not-leak",
      } as UserDocument & { internalSecretNote: string };

      const pub = toPublicUser(doc);
      expect(pub).toEqual({
        id: oid.toHexString(),
        email: "aarav@example.com",
        name: "Aarav",
        avatarUrl: null,
        authProviders: ["local", "google"],
        isEmailVerified: true,
        preferences: {
          preferredCategories: ["Tech", "Global"],
          defaultCategory: "Tech",
          preferredTopics: ["ai"],
          theme: "system",
          summaryLength: "medium",
        },
        createdAt: now,
        updatedAt: now,
      });
      expect(pub).not.toHaveProperty("passwordHash");
      expect(pub).not.toHaveProperty("googleId");
      expect(pub).not.toHaveProperty("lastLoginAt");
      expect(pub).not.toHaveProperty("_id");
      expect(pub).not.toHaveProperty("internalSecretNote");
    });
  });

  describe("User Repository", () => {
    it("normalizes emails and performs CRUD with optional session propagation", async () => {
      const { db, collections } = createDbMock();
      expect(normalizeEmail("  User.Name@Example.COM ")).toBe(
        "user.name@example.com"
      );

      const created = await createUser(
        {
          email: "  Aarav@Example.COM ",
          name: "  Aarav Sharma ",
          passwordHash: "$2b$12$hashed",
          authProviders: ["local"],
          isEmailVerified: false,
        },
        { db, session: fakeSession }
      );

      const usersCol = collections.get("users")!;
      expect(created.email).toBe("aarav@example.com");
      expect(created.name).toBe("Aarav Sharma");
      expect(created.preferences).toEqual(DEFAULT_USER_PREFERENCES);
      expect(usersCol.insertOne).toHaveBeenCalledWith(created, {
        session: fakeSession,
      });

      usersCol.findOne.mockResolvedValueOnce(created);
      const byEmail = await findUserByEmail("  AARAV@example.com ", {
        db,
        session: fakeSession,
      });
      expect(byEmail).toBe(created);
      expect(usersCol.findOne).toHaveBeenCalledWith(
        { email: "aarav@example.com" },
        { session: fakeSession }
      );

      usersCol.findOne.mockResolvedValueOnce(created);
      await findUserByGoogleId("sub-123", { db, session: fakeSession });
      expect(usersCol.findOne).toHaveBeenLastCalledWith(
        { googleId: "sub-123" },
        { session: fakeSession }
      );

      usersCol.findOne.mockResolvedValueOnce(created);
      const pub = await findPublicUserById(created._id.toHexString(), {
        db,
        session: fakeSession,
      });
      expect(pub?.id).toBe(created._id.toHexString());
      expect(pub).not.toHaveProperty("passwordHash");

      expect(await findUserById("invalid-object-id", { db })).toBeNull();

      usersCol.findOneAndUpdate.mockResolvedValueOnce({
        ...created,
        isEmailVerified: true,
      });
      const updated = await updateUserById(
        created._id,
        { isEmailVerified: true },
        { db, session: fakeSession }
      );
      expect(updated?.isEmailVerified).toBe(true);
      expect(usersCol.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: created._id },
        { $set: expect.objectContaining({ isEmailVerified: true }) },
        { returnDocument: "after", session: fakeSession }
      );

      usersCol.findOneAndUpdate.mockResolvedValueOnce({
        ...created,
        preferences: { ...created.preferences, theme: "dark" },
      });
      const prefUpdated = await updateUserPreferencesById(
        created._id,
        { theme: "dark" },
        { db, session: fakeSession }
      );
      expect(prefUpdated?.preferences.theme).toBe("dark");
      expect(usersCol.findOneAndUpdate).toHaveBeenLastCalledWith(
        { _id: created._id },
        {
          $set: expect.objectContaining({
            "preferences.theme": "dark",
            updatedAt: expect.any(Date),
          }),
        },
        { returnDocument: "after", session: fakeSession }
      );
    });

    it("maps duplicate email 11000 error to AppError 409", async () => {
      const { db, collections } = createDbMock();
      await createUser(
        {
          email: "dup@example.com",
          name: "User",
          authProviders: ["local"],
          isEmailVerified: false,
        },
        { db }
      );
      const usersCol = collections.get("users")!;
      usersCol.insertOne.mockRejectedValueOnce(
        Object.assign(new Error("E11000"), { code: 11000 })
      );

      await expect(
        createUser(
          {
            email: "dup@example.com",
            name: "User",
            authProviders: ["local"],
            isEmailVerified: false,
          },
          { db }
        )
      ).rejects.toBeInstanceOf(AppError);
    });
  });

  describe("Refresh Token Repository", () => {
    it("creates, queries, conditionally revokes, and revokes token families with session support", async () => {
      const { db, collections } = createDbMock();
      const expiresAt = new Date("2026-12-12T10:00:00.000Z");

      const tokenDoc = await createRefreshToken(
        {
          userId: "6751abc1234567890abcdef1",
          familyId: "family-1",
          tokenHash: "sha256-hash-1",
          expiresAt,
          userAgent: "Mozilla/5.0",
          ipAddress: "127.0.0.1",
        },
        { db, session: fakeSession }
      );

      const col = collections.get("refresh_tokens")!;
      expect(col.insertOne).toHaveBeenCalledWith(tokenDoc, {
        session: fakeSession,
      });
      expect(tokenDoc.revokedAt).toBeNull();

      col.findOne.mockResolvedValueOnce(tokenDoc);
      const found = await findRefreshTokenByHash("sha256-hash-1", {
        db,
        session: fakeSession,
      });
      expect(found).toBe(tokenDoc);

      await findRefreshTokensByUserAndFamily(
        "6751abc1234567890abcdef1",
        "family-1",
        { db, session: fakeSession }
      );
      expect(col.find).toHaveBeenCalledWith(
        { userId: "6751abc1234567890abcdef1", familyId: "family-1" },
        { session: fakeSession }
      );

      const now = new Date("2026-12-05T11:00:00.000Z");
      col.findOneAndUpdate.mockResolvedValueOnce({
        ...tokenDoc,
        revokedAt: now,
        revokedReason: "rotated",
        replacedByTokenHash: "sha256-hash-2",
      });
      const revoked = await revokeRefreshTokenConditionally(
        tokenDoc._id,
        {
          revokedReason: "rotated",
          replacedByTokenHash: "sha256-hash-2",
          now,
        },
        { db, session: fakeSession }
      );
      expect(revoked?.revokedReason).toBe("rotated");
      expect(col.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: tokenDoc._id, revokedAt: null, expiresAt: { $gt: now } },
        {
          $set: {
            revokedAt: now,
            revokedReason: "rotated",
            replacedByTokenHash: "sha256-hash-2",
          },
        },
        { returnDocument: "after", session: fakeSession }
      );

      await revokeRefreshTokenById(tokenDoc._id, "logout", null, {
        db,
        session: fakeSession,
      });

      const modifiedCount = await revokeActiveTokensInFamily(
        "6751abc1234567890abcdef1",
        "family-1",
        "reuse_detected",
        { db, session: fakeSession }
      );
      expect(modifiedCount).toBe(2);
      expect(col.updateMany).toHaveBeenCalledWith(
        {
          userId: "6751abc1234567890abcdef1",
          familyId: "family-1",
          revokedAt: null,
        },
        {
          $set: {
            revokedAt: expect.any(Date),
            revokedReason: "reuse_detected",
          },
        },
        { session: fakeSession }
      );
    });
  });

  describe("OTP Repository", () => {
    it("upserts, finds, increments attemptCount atomically, and deletes OTPs with session support", async () => {
      const { db, getCollection } = createDbMock();
      const now = new Date("2026-12-05T10:00:00.000Z");
      const expiresAt = new Date("2026-12-05T10:05:00.000Z");
      const otpId = new ObjectId();

      const otpDoc = {
        _id: otpId,
        userId: "6751abc1234567890abcdef1",
        email: "aarav@example.com",
        purpose: "email_verification" as const,
        otpHash: "hmac-sha256-hash",
        attemptCount: 0,
        maxAttempts: 5,
        resendCount: 1,
        lastSentAt: now,
        expiresAt,
        createdAt: now,
      };

      const col = getCollection("email_verification_otps");
      col.findOneAndUpdate.mockResolvedValueOnce(otpDoc);

      const upserted = await upsertOtp(
        {
          userId: "6751abc1234567890abcdef1",
          email: "  AARAV@Example.com ",
          otpHash: "hmac-sha256-hash",
          lastSentAt: now,
          expiresAt,
          incrementResendCount: true,
        },
        { db, session: fakeSession }
      );

      expect(upserted).toEqual(otpDoc);
      expect(col.findOneAndUpdate).toHaveBeenCalledWith(
        { userId: "6751abc1234567890abcdef1", purpose: "email_verification" },
        {
          $set: {
            email: "aarav@example.com",
            otpHash: "hmac-sha256-hash",
            attemptCount: 0,
            maxAttempts: 5,
            lastSentAt: now,
            expiresAt,
          },
          $inc: { resendCount: 1 },
          $setOnInsert: { createdAt: now },
        },
        { upsert: true, returnDocument: "after", session: fakeSession }
      );

      col.findOne.mockResolvedValueOnce(otpDoc);
      await findOtpByUserAndPurpose(
        "6751abc1234567890abcdef1",
        "email_verification",
        { db, session: fakeSession }
      );
      expect(col.findOne).toHaveBeenCalledWith(
        { userId: "6751abc1234567890abcdef1", purpose: "email_verification" },
        { session: fakeSession }
      );

      col.findOne.mockResolvedValueOnce(otpDoc);
      await findOtpByEmailAndPurpose(
        "  AARAV@Example.com ",
        "email_verification",
        { db, session: fakeSession }
      );
      expect(col.findOne).toHaveBeenLastCalledWith(
        { email: "aarav@example.com", purpose: "email_verification" },
        { session: fakeSession }
      );

      col.findOneAndUpdate.mockResolvedValueOnce({
        ...otpDoc,
        attemptCount: 1,
      });
      const incremented = await incrementOtpAttemptCount(otpId, 5, now, {
        db,
        session: fakeSession,
      });
      expect(incremented?.attemptCount).toBe(1);
      expect(col.findOneAndUpdate).toHaveBeenLastCalledWith(
        { _id: otpId, attemptCount: { $lt: 5 }, expiresAt: { $gt: now } },
        { $inc: { attemptCount: 1 } },
        { returnDocument: "after", session: fakeSession }
      );

      expect(
        await deleteOtpById(otpId, { db, session: fakeSession })
      ).toBe(true);
      expect(col.deleteOne).toHaveBeenCalledWith(
        { _id: otpId },
        { session: fakeSession }
      );

      expect(
        await deleteOtpByUserAndPurpose(
          "6751abc1234567890abcdef1",
          "email_verification",
          { db, session: fakeSession }
        )
      ).toBe(true);
      expect(col.deleteOne).toHaveBeenLastCalledWith(
        { userId: "6751abc1234567890abcdef1", purpose: "email_verification" },
        { session: fakeSession }
      );
    });
  });
});
