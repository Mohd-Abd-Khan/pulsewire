import { Db, ObjectId } from "mongodb";
import request from "supertest";
import { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { createRequireAuthMiddleware } from "../src/middleware/auth.middleware";
import { DEFAULT_USER_PREFERENCES, UserDocument } from "../src/models/user.model";
import { issueAccessTokenForUser } from "../src/services/jwt.service";
import { signAccessToken, signRefreshToken } from "../src/utils/jwt";

describe("Access Token Authentication Middleware", () => {
  const config = loadEnvConfig({
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
    JWT_REFRESH_EXPIRES_DAYS: "7",
  });

  const userId = new ObjectId("6751abc1234567890abcdef1");
  const verifiedUser: UserDocument = {
    _id: userId,
    email: "aarav@example.com",
    name: "Aarav Sharma",
    avatarUrl: null,
    passwordHash: "$2b$12$secretPasswordHashNeverExpose",
    authProviders: ["local"],
    googleId: "google-secret-sub-999",
    isEmailVerified: true,
    preferences: { ...DEFAULT_USER_PREFERENCES },
    lastLoginAt: null,
    createdAt: new Date("2026-12-05T10:00:00.000Z"),
    updatedAt: new Date("2026-12-05T10:00:00.000Z"),
  };

  function createMockUsersDb(userToReturn: UserDocument | null): Db {
    return {
      collection: jest.fn(() => ({
        findOne: jest.fn(async () => userToReturn),
      })),
    } as unknown as Db;
  }

  function createProtectedTestApp(userToReturn: UserDocument | null) {
    const db = createMockUsersDb(userToReturn);
    const requireAuth = createRequireAuthMiddleware({ db, config });
    return createApp((app) => {
      app.get("/api/test-protected", requireAuth, (req, res) => {
        res.status(200).json({ user: req.user });
      });
    });
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  it("allows valid Bearer access token and attaches minimal PublicUser only", async () => {
    const app = createProtectedTestApp(verifiedUser);
    const { accessToken } = issueAccessTokenForUser(verifiedUser, config);

    const res = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${accessToken}`);

    expect(res.status).toBe(200);
    expect(res.body.user).toEqual({
      id: userId.toHexString(),
      email: "aarav@example.com",
      name: "Aarav Sharma",
      avatarUrl: null,
      authProviders: ["local"],
      isEmailVerified: true,
      preferences: DEFAULT_USER_PREFERENCES,
      createdAt: "2026-12-05T10:00:00.000Z",
      updatedAt: "2026-12-05T10:00:00.000Z",
    });
    expect(res.body.user).not.toHaveProperty("passwordHash");
    expect(res.body.user).not.toHaveProperty("googleId");
    expect(res.body.user).not.toHaveProperty("lastLoginAt");
  });

  it("rejects missing or malformed Authorization headers and ignores query/body tokens", async () => {
    const app = createProtectedTestApp(verifiedUser);
    const validToken = signAccessToken(
      { userId: userId.toHexString(), email: verifiedUser.email },
      config
    );

    const missing = await request(app).get("/api/test-protected");
    expect(missing.status).toBe(401);

    const queryOnly = await request(app).get(
      `/api/test-protected?token=${validToken}`
    );
    expect(queryOnly.status).toBe(401);

    const basicScheme = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Basic ${validToken}`);
    expect(basicScheme.status).toBe(401);

    const extraParts = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${validToken} extra`);
    expect(extraParts.status).toBe(401);
  });

  it("rejects invalid signature and expired access tokens", async () => {
    const app = createProtectedTestApp(verifiedUser);

    const wrongConfig = loadEnvConfig({
      JWT_ACCESS_SECRET: "wrong-access-secret-minimum-32-chars-000",
      JWT_REFRESH_SECRET: "wrong-refresh-secret-minimum-32-chars-000",
    });
    const badSigToken = signAccessToken(
      { userId: userId.toHexString(), email: verifiedUser.email },
      wrongConfig
    );
    const badSigRes = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${badSigToken}`);
    expect(badSigRes.status).toBe(401);

    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-12-05T10:00:00.000Z"));
    const shortToken = signAccessToken(
      { userId: userId.toHexString(), email: verifiedUser.email },
      config
    );
    jest.advanceTimersByTime(16 * 60 * 1000);

    const expiredRes = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${shortToken}`);
    expect(expiredRes.status).toBe(401);
  });

  it("rejects refresh token supplied as access token", async () => {
    const app = createProtectedTestApp(verifiedUser);
    const refreshToken = signRefreshToken(
      { userId: userId.toHexString(), familyId: "fam-1" },
      config
    );

    const res = await request(app)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${refreshToken}`);

    expect(res.status).toBe(401);
  });

  it("rejects nonexistent or ineligible (unverified) users", async () => {
    const token = signAccessToken(
      { userId: userId.toHexString(), email: verifiedUser.email },
      config
    );

    const missingUserApp = createProtectedTestApp(null);
    const missingRes = await request(missingUserApp)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${token}`);
    expect(missingRes.status).toBe(401);

    const unverifiedUser: UserDocument = {
      ...verifiedUser,
      isEmailVerified: false,
    };
    const unverifiedApp = createProtectedTestApp(unverifiedUser);
    const unverifiedRes = await request(unverifiedApp)
      .get("/api/test-protected")
      .set("Authorization", `Bearer ${token}`);
    expect(unverifiedRes.status).toBe(401);
  });
});
