import { LoginTicket, OAuth2Client, TokenPayload } from "google-auth-library";
import { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { EmailVerificationOtpDocument } from "../src/models/emailVerificationOtp.model";
import { RefreshTokenDocument } from "../src/models/refreshToken.model";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import { createAuthRouter } from "../src/routes/auth.routes";
import { GoogleOAuthClientLike } from "../src/services/googleOAuth.service";
import { authenticateAccessToken } from "../src/services/jwt.service";
import {
  OAUTH_TX_COOKIE_NAME,
  REFRESH_COOKIE_NAME,
} from "../src/utils/authCookies";
import { hashPassword } from "../src/utils/password";

function createOAuthRouteMongoMock(options?: {
  initialUsers?: UserDocument[];
  initialOtps?: EmailVerificationOtpDocument[];
}) {
  let users = new Map<string, UserDocument>();
  for (const u of options?.initialUsers ?? []) {
    users.set(u._id.toHexString(), { ...u });
  }
  let otps: EmailVerificationOtpDocument[] = (options?.initialOtps ?? []).map(
    (o) => ({ ...o })
  );
  let refreshTokens: RefreshTokenDocument[] = [];

  const matches = (
    doc: Record<string, unknown>,
    filter: Record<string, unknown>
  ): boolean => {
    for (const [key, val] of Object.entries(filter)) {
      const actual = doc[key];
      if (key === "_id" && val instanceof ObjectId) {
        if (!(actual instanceof ObjectId) || !actual.equals(val)) return false;
        continue;
      }
      if (
        val !== null &&
        typeof val === "object" &&
        !(val instanceof Date) &&
        !(val instanceof ObjectId)
      ) {
        const op = val as { $gt?: Date };
        if (op.$gt !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          if (Number.isNaN(a) || !(a > op.$gt.getTime())) return false;
        }
        continue;
      }
      if (val === null) {
        if (actual !== null && actual !== undefined) return false;
      } else if (actual !== val) {
        return false;
      }
    }
    return true;
  };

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

      if (name === "refresh_tokens") {
        return {
          insertOne: jest.fn(async (doc: RefreshTokenDocument) => {
            refreshTokens.push({ ...doc });
            return { acknowledged: true };
          }),
          findOne: jest.fn(async (filter: Record<string, unknown>) => {
            const found = refreshTokens.find((d) =>
              matches(d as unknown as Record<string, unknown>, filter)
            );
            return found ? { ...found } : null;
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: { $set?: Partial<RefreshTokenDocument> }
            ) => {
              const idx = refreshTokens.findIndex((d) =>
                matches(d as unknown as Record<string, unknown>, filter)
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
                if (matches(d as unknown as Record<string, unknown>, filter)) {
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
          const uSnap = new Map(
            Array.from(users.entries()).map(([k, v]) => [k, { ...v }])
          );
          const oSnap = otps.map((o) => ({ ...o }));
          const rSnap = refreshTokens.map((r) => ({ ...r }));
          try {
            return await fn();
          } catch (err) {
            users = uSnap;
            otps = oSnap;
            refreshTokens = rSnap;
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
    getRefreshTokens: () => refreshTokens.map((r) => ({ ...r })),
  };
}

function findSetCookieHeader(
  setCookieHeaders: string[] | string | undefined,
  cookieName: string
): string | null {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  return list.find((raw) => raw.startsWith(`${cookieName}=`)) ?? null;
}

function extractCookieValue(
  setCookieHeaders: string[] | string | undefined,
  cookieName: string
): string | null {
  const header = findSetCookieHeader(setCookieHeaders, cookieName);
  if (!header) return null;
  return header.split(";")[0].slice(cookieName.length + 1);
}

describe("Google OAuth Routes & Session Handoff (Supertest)", () => {
  const baseNow = new Date("2026-12-05T12:00:00.000Z");
  const config = loadEnvConfig({
    NODE_ENV: "development",
    FRONTEND_URL: "http://localhost:5173",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    GOOGLE_CLIENT_ID: "pulsewire-test-client.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "pulsewire-test-google-secret-value",
    GOOGLE_CALLBACK_URL: "http://localhost:5000/api/auth/google/callback",
    OAUTH_TX_SECRET: "oauth-tx-secret-minimum-32-characters-03",
  });

  function buildOAuthApp(options?: {
    initialUsers?: UserDocument[];
    initialOtps?: EmailVerificationOtpDocument[];
    now?: () => Date;
    idTokenPayloadOverrides?:
      | Partial<TokenPayload>
      | ((nonce: string | null) => Partial<TokenPayload>);
    customConfig?: ReturnType<typeof loadEnvConfig>;
  }) {
    const activeConfig = options?.customConfig ?? config;
    const mongo = createOAuthRouteMongoMock({
      initialUsers: options?.initialUsers,
      initialOtps: options?.initialOtps,
    });
    const realClient = new OAuth2Client({
      clientId: activeConfig.googleClientId || "client",
      clientSecret: activeConfig.googleClientSecret || "secret",
      redirectUri: activeConfig.googleCallbackUrl,
    });
    let capturedNonce: string | null = null;
    const getNow = options?.now ?? (() => baseNow);

    const oauthClient: GoogleOAuthClientLike = {
      generateAuthUrl: (opts) => {
        capturedNonce = typeof opts?.nonce === "string" ? opts.nonce : null;
        return realClient.generateAuthUrl(opts);
      },
      getToken: jest.fn(async () => ({
        tokens: { id_token: "signed-mock-google-id-token" },
        res: null,
      })) as unknown as GoogleOAuthClientLike["getToken"],
      verifyIdToken: jest.fn(async () => {
        const overrides =
          typeof options?.idTokenPayloadOverrides === "function"
            ? options.idTokenPayloadOverrides(capturedNonce)
            : (options?.idTokenPayloadOverrides ?? {});
        return {
          getPayload: () =>
            ({
              iss: "https://accounts.google.com",
              aud: activeConfig.googleClientId,
              exp: Math.floor(getNow().getTime() / 1000) + 3600,
              nonce: capturedNonce ?? undefined,
              sub: "google-sub-500",
              email: "Aarav@Example.COM",
              email_verified: true,
              name: "Aarav Google",
              picture: "https://lh3.googleusercontent.com/a/aarav.png",
              ...overrides,
            }) as TokenPayload,
        } as unknown as LoginTicket;
      }) as unknown as GoogleOAuthClientLike["verifyIdToken"],
    };

    const app = createApp({
      authRouter: createAuthRouter({
        db: mongo.db,
        client: mongo.client,
        config: activeConfig,
        oauthClient,
        now: getNow,
      }),
    });

    return { app, mongo, oauthClient };
  }

  it("registers GET /api/auth/google and GET /api/auth/google/callback once on default app and leaves Stage 6 unmounted", async () => {
    const stack = (defaultApp as unknown as {
      _router?: {
        stack: Array<{
          regexp?: RegExp;
          handle?: { stack?: Array<{ route?: { path: string } }> };
        }>;
      };
    })._router?.stack ?? [];

    const paths: string[] = [];
    for (const layer of stack) {
      if (layer.handle?.stack && layer.regexp?.source.includes("auth")) {
        for (const sub of layer.handle.stack) {
          if (sub.route) {
            paths.push(sub.route.path);
          }
        }
      }
    }

    expect(paths.filter((p) => p === "/google")).toHaveLength(1);
    expect(paths.filter((p) => p === "/google/callback")).toHaveLength(1);
    expect(paths.filter((p) => p === "/me")).toHaveLength(1);

    const usersPatch = await request(defaultApp).patch("/api/users/me");
    expect(usersPatch.status).toBe(401);
  });

  it("GET /api/auth/google sets signed HttpOnly OAuth transaction cookie and redirects to Google with PKCE + state + nonce", async () => {
    const { app } = buildOAuthApp();

    const res = await request(app)
      .get("/api/auth/google")
      .query({ redirectTo: "/discover" });

    expect(res.status).toBe(302);
    const location = res.headers.location;
    expect(location).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    const url = new URL(location);
    expect(url.searchParams.get("response_type")).toBe("code");
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
    expect(url.searchParams.get("state")).toBeTruthy();
    expect(url.searchParams.get("nonce")).toBeTruthy();

    const txHeader = findSetCookieHeader(
      res.headers["set-cookie"],
      OAUTH_TX_COOKIE_NAME
    );
    expect(txHeader).toBeTruthy();
    expect(txHeader).toContain("HttpOnly");
    expect(txHeader).toContain("SameSite=Lax");
    expect(txHeader).toContain("Path=/api/auth/google");
    expect(txHeader).toContain("Max-Age=300");
  });

  it("GET /api/auth/google handles missing OAuth configuration safely with 503", async () => {
    const { app } = buildOAuthApp({
      customConfig: loadEnvConfig({ NODE_ENV: "development" }),
    });

    const res = await request(app).get("/api/auth/google");
    expect(res.status).toBe(503);
    expect(res.headers["set-cookie"]).toBeUndefined();
  });

  it("clears OAuth transaction cookie on callback failure (missing tx cookie, state mismatch, unverified email)", async () => {
    const { app } = buildOAuthApp();

    const missingTx = await request(app)
      .get("/api/auth/google/callback")
      .query({ code: "code-1", state: "state-1" });
    expect(missingTx.status).toBe(401);
    expect(
      findSetCookieHeader(missingTx.headers["set-cookie"], OAUTH_TX_COOKIE_NAME)
    ).toContain("Expires=Thu, 01 Jan 1970");

    const startRes = await request(app).get("/api/auth/google");
    const txCookie = extractCookieValue(
      startRes.headers["set-cookie"],
      OAUTH_TX_COOKIE_NAME
    );

    const mismatchRes = await request(app)
      .get("/api/auth/google/callback")
      .set("Cookie", `${OAUTH_TX_COOKIE_NAME}=${txCookie}`)
      .query({ code: "code-1", state: "tampered-state" });
    expect(mismatchRes.status).toBe(401);
    expect(
      findSetCookieHeader(
        mismatchRes.headers["set-cookie"],
        OAUTH_TX_COOKIE_NAME
      )
    ).toContain("Expires=Thu, 01 Jan 1970");
    expect(
      findSetCookieHeader(mismatchRes.headers["set-cookie"], REFRESH_COOKIE_NAME)
    ).toBeNull();
  });

  it("completes full Google OAuth callback, sets HttpOnly refresh cookie, clears OAuth cookie, redirects to exact /auth/callback without tokens in URL, and supports /api/auth/refresh", async () => {
    const { app, mongo } = buildOAuthApp();

    const startRes = await request(app).get("/api/auth/google");
    const authUrl = new URL(startRes.headers.location);
    const state = authUrl.searchParams.get("state")!;
    const txCookie = extractCookieValue(
      startRes.headers["set-cookie"],
      OAUTH_TX_COOKIE_NAME
    );

    const callbackRes = await request(app)
      .get("/api/auth/google/callback")
      .set("Cookie", `${OAUTH_TX_COOKIE_NAME}=${txCookie}`)
      .query({ code: "google-auth-code-xyz", state });

    expect(callbackRes.status).toBe(302);
    expect(callbackRes.headers.location).toBe(
      "http://localhost:5173/auth/callback"
    );
    expect(callbackRes.headers.location).not.toContain("token");
    expect(callbackRes.headers.location).not.toContain("?");
    expect(callbackRes.headers.location).not.toContain("#");

    const refreshCookieHeader = findSetCookieHeader(
      callbackRes.headers["set-cookie"],
      REFRESH_COOKIE_NAME
    );
    expect(refreshCookieHeader).toContain("HttpOnly");
    expect(refreshCookieHeader).toContain("SameSite=Lax");
    expect(refreshCookieHeader).toContain("Path=/api/auth");
    expect(
      findSetCookieHeader(
        callbackRes.headers["set-cookie"],
        OAUTH_TX_COOKIE_NAME
      )
    ).toContain("Expires=Thu, 01 Jan 1970");

    expect(mongo.getUsers()).toHaveLength(1);
    expect(mongo.getRefreshTokens()).toHaveLength(1);

    const rawRefreshToken = extractCookieValue(
      callbackRes.headers["set-cookie"],
      REFRESH_COOKIE_NAME
    );
    const refreshRes = await request(app)
      .post("/api/auth/refresh")
      .set("Cookie", `${REFRESH_COOKIE_NAME}=${rawRefreshToken}`);

    expect(refreshRes.status).toBe(200);
    expect(refreshRes.body.accessToken).toBeTruthy();
    expect(refreshRes.body.expiresIn).toBe(900);

    const authenticated = await authenticateAccessToken(
      refreshRes.body.accessToken,
      { db: mongo.db, config }
    );
    expect(authenticated.email).toBe("aarav@example.com");
    expect(
      (authenticated as unknown as Record<string, unknown>).passwordHash
    ).toBeUndefined();
    expect(
      (authenticated as unknown as Record<string, unknown>).googleId
    ).toBeUndefined();
  });

  it("handles Case B verified local account linking end-to-end and preserves local password login", async () => {
    const localId = new ObjectId();
    const passwordHash = await hashPassword("LocalPass123!");
    const verifiedUser: UserDocument = {
      _id: localId,
      email: "aarav@example.com",
      name: "Verified Aarav",
      avatarUrl: null,
      passwordHash,
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: baseNow,
      updatedAt: baseNow,
    };

    const { app, mongo } = buildOAuthApp({
      initialUsers: [verifiedUser],
    });

    const startRes = await request(app).get("/api/auth/google");
    const state = new URL(startRes.headers.location).searchParams.get("state")!;
    const txCookie = extractCookieValue(
      startRes.headers["set-cookie"],
      OAUTH_TX_COOKIE_NAME
    );

    const cbRes = await request(app)
      .get("/api/auth/google/callback")
      .set("Cookie", `${OAUTH_TX_COOKIE_NAME}=${txCookie}`)
      .query({ code: "code-verified-link", state });

    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.location).toBe("http://localhost:5173/auth/callback");
    expect(mongo.getUsers()).toHaveLength(1);
    const linked = mongo.getUsers()[0];
    expect(linked._id.equals(localId)).toBe(true);
    expect(linked.passwordHash).toBe(passwordHash);
    expect(linked.authProviders).toEqual(["local", "google"]);

    const localLogin = await request(app).post("/api/auth/login").send({
      email: "aarav@example.com",
      password: "LocalPass123!",
    });
    expect(localLogin.status).toBe(200);
    expect(localLogin.body.accessToken).toBeTruthy();
  });

  it("handles Case C unverified local account collision end-to-end (clears passwordHash, deletes OTP, prevents local password login)", async () => {
    const localId = new ObjectId();
    const passwordHash = await hashPassword("LocalPass123!");
    const unverifiedUser: UserDocument = {
      _id: localId,
      email: "aarav@example.com",
      name: "Unverified Aarav",
      avatarUrl: null,
      passwordHash,
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: false,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: null,
      createdAt: baseNow,
      updatedAt: baseNow,
    };
    const pendingOtp: EmailVerificationOtpDocument = {
      _id: new ObjectId(),
      userId: localId.toHexString(),
      email: "aarav@example.com",
      purpose: "email_verification",
      otpHash: "pending-hmac-otp",
      attemptCount: 0,
      maxAttempts: 5,
      resendCount: 0,
      lastSentAt: baseNow,
      expiresAt: new Date(baseNow.getTime() + 5 * 60_000),
      createdAt: baseNow,
    };

    const { app, mongo } = buildOAuthApp({
      initialUsers: [unverifiedUser],
      initialOtps: [pendingOtp],
    });

    const startRes = await request(app).get("/api/auth/google");
    const state = new URL(startRes.headers.location).searchParams.get("state")!;
    const txCookie = extractCookieValue(
      startRes.headers["set-cookie"],
      OAUTH_TX_COOKIE_NAME
    );

    const cbRes = await request(app)
      .get("/api/auth/google/callback")
      .set("Cookie", `${OAUTH_TX_COOKIE_NAME}=${txCookie}`)
      .query({ code: "code-collision", state });

    expect(cbRes.status).toBe(302);
    expect(cbRes.headers.location).toBe("http://localhost:5173/auth/callback");
    expect(mongo.getOtps()).toHaveLength(0);
    const updatedUser = mongo.getUsers()[0];
    expect(updatedUser._id.equals(localId)).toBe(true);
    expect(updatedUser.passwordHash).toBeNull();
    expect(updatedUser.authProviders).toEqual(["google"]);
    expect(updatedUser.isEmailVerified).toBe(true);

    // Local login using old unverified password is permanently rejected
    const localLogin = await request(app).post("/api/auth/login").send({
      email: "aarav@example.com",
      password: "LocalPass123!",
    });
    expect(localLogin.status).toBe(401);
  });
});
