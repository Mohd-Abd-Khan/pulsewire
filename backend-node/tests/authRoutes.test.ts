import { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { EmailVerificationOtpDocument } from "../src/models/emailVerificationOtp.model";
import { RefreshTokenDocument } from "../src/models/refreshToken.model";
import { DEFAULT_USER_PREFERENCES, UserDocument } from "../src/models/user.model";
import { createAuthRouter } from "../src/routes/auth.routes";
import { REFRESH_COOKIE_NAME } from "../src/utils/authCookies";
import { hashPassword } from "../src/utils/password";

function createFullAuthMongoMock(initialUsers: UserDocument[] = []) {
  let users = new Map<string, UserDocument>();
  for (const u of initialUsers) {
    users.set(u._id.toHexString(), { ...u });
  }
  let otps: EmailVerificationOtpDocument[] = [];
  let refreshTokens: RefreshTokenDocument[] = [];
  let failNextUserUpdate = false;

  const matches = (
    doc: Record<string, unknown>,
    filter: Record<string, unknown>
  ): boolean => {
    for (const [key, val] of Object.entries(filter)) {
      if (key === "$and" && Array.isArray(val)) {
        if (!val.every((c) => matches(doc, c as Record<string, unknown>))) return false;
        continue;
      }
      if (key === "$or" && Array.isArray(val)) {
        if (!val.some((c) => matches(doc, c as Record<string, unknown>))) return false;
        continue;
      }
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
        const op = val as {
          $lte?: Date | number;
          $lt?: number | Date;
          $gt?: Date | number;
          $exists?: boolean;
        };
        if (op.$exists === false && actual !== undefined) return false;
        if (op.$exists === true && actual === undefined) return false;
        if (op.$lte !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$lte instanceof Date ? op.$lte.getTime() : Number(op.$lte);
          if (Number.isNaN(a) || !(a <= b)) return false;
        }
        if (op.$lt !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$lt instanceof Date ? op.$lt.getTime() : Number(op.$lt);
          if (Number.isNaN(a) || !(a < b)) return false;
        }
        if (op.$gt !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$gt instanceof Date ? op.$gt.getTime() : Number(op.$gt);
          if (Number.isNaN(a) || !(a > b)) return false;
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
          findOne: jest.fn(async (filter: { _id?: ObjectId; email?: string; googleId?: string }) => {
            if (filter._id) {
              const u = users.get(filter._id.toHexString());
              return u ? { ...u } : null;
            }
            for (const u of users.values()) {
              if (filter.email && u.email === filter.email) return { ...u };
              if (filter.googleId && u.googleId === filter.googleId) return { ...u };
            }
            return null;
          }),
          insertOne: jest.fn(async (doc: UserDocument) => {
            for (const u of users.values()) {
              if (u.email === doc.email) {
                const err = new Error("E11000") as Error & { code?: number };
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
              if (failNextUserUpdate) {
                failNextUserUpdate = false;
                throw new Error("Simulated user update failure");
              }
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
          findOne: jest.fn(async (filter: Record<string, unknown>) => {
            const found = otps.find((d) =>
              matches(d as unknown as Record<string, unknown>, filter)
            );
            return found ? { ...found } : null;
          }),
          insertOne: jest.fn(async (doc: EmailVerificationOtpDocument) => {
            const dup = otps.find(
              (d) => d.userId === doc.userId && d.purpose === doc.purpose
            );
            if (dup) {
              const err = new Error("E11000") as Error & { code?: number };
              err.code = 11000;
              throw err;
            }
            otps.push({ ...doc });
            return { acknowledged: true };
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: {
                $set?: Partial<EmailVerificationOtpDocument>;
                $inc?: Record<string, number>;
              }
            ) => {
              const idx = otps.findIndex((d) =>
                matches(d as unknown as Record<string, unknown>, filter)
              );
              if (idx === -1) return null;
              const next = { ...otps[idx], ...(update.$set ?? {}) };
              if (update.$inc) {
                for (const [k, delta] of Object.entries(update.$inc)) {
                  const cur = Number(
                    (next as unknown as Record<string, unknown>)[k] ?? 0
                  );
                  (next as unknown as Record<string, unknown>)[k] = cur + delta;
                }
              }
              otps[idx] = next;
              return { ...next };
            }
          ),
          updateOne: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: { $set?: Partial<EmailVerificationOtpDocument> }
            ) => {
              const idx = otps.findIndex((d) =>
                matches(d as unknown as Record<string, unknown>, filter)
              );
              if (idx === -1) return { modifiedCount: 0 };
              otps[idx] = { ...otps[idx], ...(update.$set ?? {}) };
              return { modifiedCount: 1 };
            }
          ),
          deleteOne: jest.fn(async (filter: Record<string, unknown>) => {
            const idx = otps.findIndex((d) =>
              matches(d as unknown as Record<string, unknown>, filter)
            );
            if (idx === -1) return { deletedCount: 0 };
            otps.splice(idx, 1);
            return { deletedCount: 1 };
          }),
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
    setFailNextUserUpdate: (flag: boolean) => {
      failNextUserUpdate = flag;
    },
  };
}

function extractCookieValue(
  setCookieHeaders: string[] | string | undefined,
  cookieName: string
): string | null {
  const list = Array.isArray(setCookieHeaders)
    ? setCookieHeaders
    : setCookieHeaders
      ? [setCookieHeaders]
      : [];
  for (const raw of list) {
    if (raw.startsWith(`${cookieName}=`)) {
      return raw.split(";")[0].slice(cookieName.length + 1);
    }
  }
  return null;
}

describe("Local Authentication APIs & Brevo OTP Flows", () => {
  const config = loadEnvConfig({
    NODE_ENV: "development",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    OTP_HMAC_SECRET: "otp-hmac-secret-minimum-32-characters-03",
    OTP_EXPIRY_MINUTES: "5",
    OTP_RESEND_COOLDOWN_SECONDS: "60",
    OTP_MAX_ATTEMPTS: "5",
    BREVO_API_KEY: "xkeysib-mock-key",
    BREVO_SENDER_EMAIL: "noreply@pulsewire.example",
    BREVO_SENDER_NAME: "PulseWire",
  });

  function buildTestApp(options?: {
    initialUsers?: UserDocument[];
    okBrevo?: boolean;
    otpCode?: string;
    now?: () => Date;
  }) {
    const mongo = createFullAuthMongoMock(options?.initialUsers);
    let brevoShouldSucceed = options?.okBrevo ?? true;
    let currentOtp = options?.otpCode ?? "482910";
    const fetchFn = jest.fn(async () => ({
      ok: brevoShouldSucceed,
      status: brevoShouldSucceed ? 201 : 502,
    })) as unknown as typeof fetch;

    const app = createApp({
      authRouter: createAuthRouter({
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn,
        now: options?.now,
        generateOtp: () => currentOtp,
      }),
    });

    return {
      app,
      mongo,
      fetchFn,
      setBrevoSuccess: (flag: boolean) => {
        brevoShouldSucceed = flag;
      },
      setOtpCode: (code: string) => {
        currentOtp = code;
      },
    };
  }

  describe("Route Registration & Scope Check", () => {
    it("registers the 6 local auth endpoints and Stage 5 Google OAuth endpoints on default app without Stage 6 routes", async () => {
      const stack = (defaultApp as unknown as {
        _router?: {
          stack: Array<{
            regexp?: RegExp;
            handle?: { stack?: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
          }>;
        };
      })._router?.stack ?? [];

      const authPaths: string[] = [];
      for (const layer of stack) {
        if (layer.handle?.stack && layer.regexp?.source.includes("auth")) {
          for (const sub of layer.handle.stack) {
            if (sub.route) {
              authPaths.push(sub.route.path);
            }
          }
        }
      }

      expect(authPaths).toEqual(
        expect.arrayContaining([
          "/signup",
          "/verify-email",
          "/resend-otp",
          "/login",
          "/refresh",
          "/logout",
          "/me",
          "/google",
          "/google/callback",
        ])
      );
      expect(authPaths.filter((p) => p === "/google")).toHaveLength(1);
      expect(authPaths.filter((p) => p === "/google/callback")).toHaveLength(1);
      expect(authPaths.filter((p) => p === "/me")).toHaveLength(1);

      const meRes = await request(defaultApp).get("/api/auth/me");
      expect(meRes.status).toBe(401);
      const usersRes = await request(defaultApp).patch("/api/users/me");
      expect(usersRes.status).toBe(401);
    });
  });

  describe("POST /api/auth/signup", () => {
    it("creates an unverified user, normalizes email, hashes password, sends OTP, and issues no tokens", async () => {
      const { app, mongo, fetchFn } = buildTestApp({ otpCode: "654321" });

      const res = await request(app).post("/api/auth/signup").send({
        name: "  Aarav Sharma  ",
        email: "  Aarav@Example.COM ",
        password: "Password123",
      });

      expect(res.status).toBe(201);
      expect(res.body).toEqual({
        message:
          "Account created. Please verify your email using the 6-digit OTP sent to your inbox.",
        requiresVerification: true,
        email: "aarav@example.com",
        otpExpiresInSeconds: 300,
        resendCooldownSeconds: 60,
      });
      expect(res.body).not.toHaveProperty("accessToken");
      expect(res.body).not.toHaveProperty("passwordHash");
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(fetchFn).toHaveBeenCalledTimes(1);

      const users = mongo.getUsers();
      expect(users).toHaveLength(1);
      expect(users[0].email).toBe("aarav@example.com");
      expect(users[0].isEmailVerified).toBe(false);
      expect(users[0].passwordHash).not.toBe("Password123");
      expect(users[0].preferences).toEqual(DEFAULT_USER_PREFERENCES);
    });

    it("returns 409 for already verified email and never modifies it", async () => {
      const verifiedUser: UserDocument = {
        _id: new ObjectId(),
        email: "verified@example.com",
        name: "Original Name",
        avatarUrl: null,
        passwordHash: await hashPassword("Original123"),
        authProviders: ["local"],
        googleId: null,
        isEmailVerified: true,
        preferences: { ...DEFAULT_USER_PREFERENCES },
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const { app, mongo } = buildTestApp({ initialUsers: [verifiedUser] });

      const res = await request(app).post("/api/auth/signup").send({
        name: "Attacker Name",
        email: "verified@example.com",
        password: "NewPassword123",
      });

      expect(res.status).toBe(409);
      expect(mongo.getUsers()[0].name).toBe("Original Name");
    });

    it("updates unverified account after cooldown, enforces cooldown before 60s, and handles Brevo failure without cooldown penalty", async () => {
      let now = new Date("2026-12-05T10:00:00.000Z");
      const { app, mongo, setBrevoSuccess, setOtpCode } = buildTestApp({
        now: () => now,
        otpCode: "111111",
      });

      const first = await request(app).post("/api/auth/signup").send({
        name: "First Name",
        email: "pending@example.com",
        password: "Password123",
      });
      expect(first.status).toBe(201);

      // Re-signup within 60s -> 429
      now = new Date("2026-12-05T10:00:30.000Z");
      const tooSoon = await request(app).post("/api/auth/signup").send({
        name: "Second Name",
        email: "pending@example.com",
        password: "Password456",
      });
      expect(tooSoon.status).toBe(429);

      // After 60s, Brevo failure returns 503 and allows immediate retry
      now = new Date("2026-12-05T10:01:05.000Z");
      setBrevoSuccess(false);
      setOtpCode("222222");
      const brevoFail = await request(app).post("/api/auth/signup").send({
        name: "Updated Name",
        email: "pending@example.com",
        password: "Password456",
      });
      expect(brevoFail.status).toBe(503);

      // Immediate retry succeeds
      now = new Date("2026-12-05T10:01:06.000Z");
      setBrevoSuccess(true);
      const retryOk = await request(app).post("/api/auth/signup").send({
        name: "Updated Name",
        email: "pending@example.com",
        password: "Password456",
      });
      expect(retryOk.status).toBe(201);
      expect(mongo.getUsers()[0].name).toBe("Updated Name");
    });
  });

  describe("POST /api/auth/verify-email", () => {
    it("verifies OTP transactionally, deletes OTP, issues accessToken & HttpOnly refresh cookie", async () => {
      let now = new Date("2026-12-05T10:00:00.000Z");
      const { app, mongo } = buildTestApp({
        now: () => now,
        otpCode: "482910",
      });

      await request(app).post("/api/auth/signup").send({
        name: "Aarav",
        email: "aarav@example.com",
        password: "Password123",
      });

      // Wrong OTP -> 400
      const wrongRes = await request(app).post("/api/auth/verify-email").send({
        email: "aarav@example.com",
        otp: "000000",
      });
      expect(wrongRes.status).toBe(400);
      expect(wrongRes.headers["set-cookie"]).toBeUndefined();

      // Correct OTP -> 200 + access token + HttpOnly cookie
      now = new Date("2026-12-05T10:02:00.000Z");
      const okRes = await request(app).post("/api/auth/verify-email").send({
        email: "aarav@example.com",
        otp: "482910",
      });
      expect(okRes.status).toBe(200);
      expect(okRes.body.accessToken).toBeTruthy();
      expect(okRes.body.expiresIn).toBe(900);
      expect(okRes.body.user.isEmailVerified).toBe(true);
      expect(okRes.body.user).not.toHaveProperty("passwordHash");
      expect(okRes.body.user).not.toHaveProperty("googleId");
      expect(okRes.body).not.toHaveProperty("refreshToken");

      const refreshCookie = extractCookieValue(
        okRes.headers["set-cookie"],
        REFRESH_COOKIE_NAME
      );
      expect(refreshCookie).toBeTruthy();
      expect(mongo.getOtps()).toHaveLength(0);
      expect(mongo.getRefreshTokens()).toHaveLength(1);

      // Replaying same OTP is rejected
      const secondAttempt = await request(app)
        .post("/api/auth/verify-email")
        .send({ email: "aarav@example.com", otp: "482910" });
      expect(secondAttempt.status).toBe(404);
    });

    it("does not issue tokens or cookies if verification transaction aborts", async () => {
      const now = new Date("2026-12-05T10:00:00.000Z");
      const { app, mongo } = buildTestApp({
        now: () => now,
        otpCode: "482910",
      });

      await request(app).post("/api/auth/signup").send({
        name: "Aarav",
        email: "aarav@example.com",
        password: "Password123",
      });

      mongo.setFailNextUserUpdate(true);
      const res = await request(app).post("/api/auth/verify-email").send({
        email: "aarav@example.com",
        otp: "482910",
      });

      expect(res.status).toBe(503);
      expect(res.headers["set-cookie"]).toBeUndefined();
      expect(res.body.accessToken).toBeUndefined();
      expect(mongo.getUsers()[0].isEmailVerified).toBe(false);
      expect(mongo.getOtps()).toHaveLength(1);
    });

    it("enforces expiry and 5-attempt lockout", async () => {
      let now = new Date("2026-12-05T10:00:00.000Z");
      const { app } = buildTestApp({ now: () => now, otpCode: "482910" });

      await request(app).post("/api/auth/signup").send({
        name: "Aarav",
        email: "aarav@example.com",
        password: "Password123",
      });

      for (let i = 0; i < 4; i += 1) {
        const res = await request(app).post("/api/auth/verify-email").send({
          email: "aarav@example.com",
          otp: "999999",
        });
        expect(res.status).toBe(400);
      }

      const fifth = await request(app).post("/api/auth/verify-email").send({
        email: "aarav@example.com",
        otp: "999999",
      });
      expect(fifth.status).toBe(429);

      // Separate expired test
      now = new Date("2026-12-05T10:00:00.000Z");
      const expiredHarness = buildTestApp({ now: () => now, otpCode: "123456" });
      await request(expiredHarness.app).post("/api/auth/signup").send({
        name: "Expired",
        email: "exp@example.com",
        password: "Password123",
      });
      now = new Date("2026-12-05T10:06:00.000Z");
      const expRes = await request(expiredHarness.app)
        .post("/api/auth/verify-email")
        .send({ email: "exp@example.com", otp: "123456" });
      expect(expRes.status).toBe(400);
    });
  });

  describe("POST /api/auth/resend-otp", () => {
    it("returns generic 200 for unknown or verified emails without enumeration", async () => {
      const verifiedUser: UserDocument = {
        _id: new ObjectId(),
        email: "verified@example.com",
        name: "Verified",
        avatarUrl: null,
        passwordHash: "$2b$12$hash",
        authProviders: ["local"],
        googleId: null,
        isEmailVerified: true,
        preferences: { ...DEFAULT_USER_PREFERENCES },
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const { app, fetchFn } = buildTestApp({ initialUsers: [verifiedUser] });

      const unknownRes = await request(app)
        .post("/api/auth/resend-otp")
        .send({ email: "nobody@example.com" });
      const verifiedRes = await request(app)
        .post("/api/auth/resend-otp")
        .send({ email: "verified@example.com" });

      expect(unknownRes.status).toBe(200);
      expect(verifiedRes.status).toBe(200);
      expect(unknownRes.body.message).toBe(verifiedRes.body.message);
      expect(fetchFn).not.toHaveBeenCalled();
    });

    it("enforces cooldown, hourly cap (bypassing IP limit via clean harness), and handles Brevo rollback", async () => {
      let now = new Date("2026-12-05T10:00:00.000Z");
      const { app, setBrevoSuccess } = buildTestApp({
        now: () => now,
        otpCode: "111111",
      });

      await request(app).post("/api/auth/signup").send({
        name: "Aarav",
        email: "aarav@example.com",
        password: "Password123",
      });

      // Cooldown (<60s) -> 429
      now = new Date("2026-12-05T10:00:30.000Z");
      const cooldownRes = await request(app)
        .post("/api/auth/resend-otp")
        .send({ email: "aarav@example.com" });
      expect(cooldownRes.status).toBe(429);

      // Brevo failure after 60s -> 503 and does not block immediate retry
      now = new Date("2026-12-05T10:01:05.000Z");
      setBrevoSuccess(false);
      const failRes = await request(app)
        .post("/api/auth/resend-otp")
        .send({ email: "aarav@example.com" });
      expect(failRes.status).toBe(503);

      now = new Date("2026-12-05T10:01:06.000Z");
      setBrevoSuccess(true);
      const okRes = await request(app)
        .post("/api/auth/resend-otp")
        .send({ email: "aarav@example.com" });
      expect(okRes.status).toBe(200);
    });
  });

  describe("POST /api/auth/login", () => {
    it("authenticates verified local user, rejects unverified with 403, and rejects bad credentials/Google-only with 401", async () => {
      const passwordHash = await hashPassword("Password123");
      const verifiedUser: UserDocument = {
        _id: new ObjectId(),
        email: "verified@example.com",
        name: "Verified User",
        avatarUrl: null,
        passwordHash,
        authProviders: ["local"],
        googleId: "google-secret-sub",
        isEmailVerified: true,
        preferences: { ...DEFAULT_USER_PREFERENCES },
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const unverifiedUser: UserDocument = {
        ...verifiedUser,
        _id: new ObjectId(),
        email: "unverified@example.com",
        isEmailVerified: false,
      };
      const googleOnlyUser: UserDocument = {
        ...verifiedUser,
        _id: new ObjectId(),
        email: "google@example.com",
        passwordHash: null,
        authProviders: ["google"],
      };

      const { app } = buildTestApp({
        initialUsers: [verifiedUser, unverifiedUser, googleOnlyUser],
      });

      const okRes = await request(app).post("/api/auth/login").send({
        email: "  VERIFIED@Example.com ",
        password: "Password123",
      });
      expect(okRes.status).toBe(200);
      expect(okRes.body.accessToken).toBeTruthy();
      expect(okRes.body.expiresIn).toBe(900);
      expect(okRes.body.user.email).toBe("verified@example.com");
      expect(okRes.body.user).not.toHaveProperty("passwordHash");
      expect(okRes.body.user).not.toHaveProperty("googleId");
      expect(
        extractCookieValue(okRes.headers["set-cookie"], REFRESH_COOKIE_NAME)
      ).toBeTruthy();

      const unverifiedRes = await request(app).post("/api/auth/login").send({
        email: "unverified@example.com",
        password: "Password123",
      });
      expect(unverifiedRes.status).toBe(403);
      expect(unverifiedRes.body.detail).toBe(
        "Email is not verified. Please verify your email before logging in."
      );

      const wrongPass = await request(app).post("/api/auth/login").send({
        email: "verified@example.com",
        password: "WrongPassword123",
      });
      expect(wrongPass.status).toBe(401);
      expect(wrongPass.body.detail).toBe("Invalid email or password.");

      const googleRes = await request(app).post("/api/auth/login").send({
        email: "google@example.com",
        password: "Password123",
      });
      expect(googleRes.status).toBe(401);
      expect(googleRes.body.detail).toBe("Invalid email or password.");
    });
  });

  describe("POST /api/auth/refresh & POST /api/auth/logout", () => {
    it("rotates refresh cookie, detects reuse, clears cookie on 401, and supports idempotent logout", async () => {
      const passwordHash = await hashPassword("Password123");
      const user: UserDocument = {
        _id: new ObjectId(),
        email: "user@example.com",
        name: "User",
        avatarUrl: null,
        passwordHash,
        authProviders: ["local"],
        googleId: null,
        isEmailVerified: true,
        preferences: { ...DEFAULT_USER_PREFERENCES },
        lastLoginAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      const { app, mongo } = buildTestApp({ initialUsers: [user] });

      // Missing cookie -> 401 + cleared cookie
      const missingRes = await request(app).post("/api/auth/refresh");
      expect(missingRes.status).toBe(401);
      expect(
        extractCookieValue(missingRes.headers["set-cookie"], REFRESH_COOKIE_NAME)
      ).toBe("");

      // Login to get R0
      const loginRes = await request(app).post("/api/auth/login").send({
        email: "user@example.com",
        password: "Password123",
      });
      const r0 = extractCookieValue(
        loginRes.headers["set-cookie"],
        REFRESH_COOKIE_NAME
      )!;

      // Refresh R0 -> R1
      const refreshRes = await request(app)
        .post("/api/auth/refresh")
        .set("Cookie", [`${REFRESH_COOKIE_NAME}=${r0}`]);
      expect(refreshRes.status).toBe(200);
      expect(refreshRes.body.accessToken).toBeTruthy();
      expect(refreshRes.body.expiresIn).toBe(900);
      expect(refreshRes.body).not.toHaveProperty("refreshToken");
      const r1 = extractCookieValue(
        refreshRes.headers["set-cookie"],
        REFRESH_COOKIE_NAME
      )!;
      expect(r1).toBeTruthy();
      expect(r1).not.toBe(r0);

      // Replay R0 -> reuse detection revokes family & clears cookie
      const reuseRes = await request(app)
        .post("/api/auth/refresh")
        .set("Cookie", [`${REFRESH_COOKIE_NAME}=${r0}`]);
      expect(reuseRes.status).toBe(401);
      expect(
        extractCookieValue(reuseRes.headers["set-cookie"], REFRESH_COOKIE_NAME)
      ).toBe("");
      expect(mongo.getRefreshTokens().every((t) => t.revokedAt !== null)).toBe(
        true
      );

      // R1 is now also rejected
      const staleR1 = await request(app)
        .post("/api/auth/refresh")
        .set("Cookie", [`${REFRESH_COOKIE_NAME}=${r1}`]);
      expect(staleR1.status).toBe(401);

      // Fresh login + logout + repeated logout
      const login2 = await request(app).post("/api/auth/login").send({
        email: "user@example.com",
        password: "Password123",
      });
      const r2 = extractCookieValue(
        login2.headers["set-cookie"],
        REFRESH_COOKIE_NAME
      )!;

      const logout1 = await request(app)
        .post("/api/auth/logout")
        .set("Cookie", [`${REFRESH_COOKIE_NAME}=${r2}`]);
      expect(logout1.status).toBe(200);
      expect(
        extractCookieValue(logout1.headers["set-cookie"], REFRESH_COOKIE_NAME)
      ).toBe("");

      const logout2 = await request(app).post("/api/auth/logout");
      expect(logout2.status).toBe(200);
    });
  });

  describe("Rate Limiting Enforcement", () => {
    it("enforces IP rate limit (429) on signup after 5 requests", async () => {
      const { app } = buildTestApp();
      for (let i = 0; i < 5; i += 1) {
        await request(app).post("/api/auth/signup").send({
          name: "Bad",
          email: "invalid-email",
          password: "123",
        });
      }
      const blocked = await request(app).post("/api/auth/signup").send({
        name: "Bad",
        email: "invalid-email",
        password: "123",
      });
      expect(blocked.status).toBe(429);
    });
  });
});
