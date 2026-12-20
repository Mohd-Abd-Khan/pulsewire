import { Db, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import { createAuthRouter } from "../src/routes/auth.routes";
import { createUsersRouter } from "../src/routes/users.routes";
import { issueAccessTokenForUser } from "../src/services/jwt.service";
import { signAccessToken, signRefreshToken } from "../src/utils/jwt";

function applyDotNotationSet(
  target: Record<string, unknown>,
  updates: Record<string, unknown>
): Record<string, unknown> {
  const clone: Record<string, unknown> = {
    ...target,
    preferences: { ...(target.preferences as Record<string, unknown>) },
  };
  for (const [key, value] of Object.entries(updates)) {
    if (key.includes(".")) {
      const [parent, child] = key.split(".");
      const nested = {
        ...((clone[parent] as Record<string, unknown>) ?? {}),
        [child]: value,
      };
      clone[parent] = nested;
    } else {
      clone[key] = value;
    }
  }
  return clone;
}

function createUsersMongoMock(initialUsers: UserDocument[] = []) {
  const users = new Map<string, UserDocument>();
  for (const u of initialUsers) {
    users.set(u._id.toHexString(), {
      ...u,
      authProviders: [...u.authProviders],
      preferences: {
        ...u.preferences,
        preferredCategories: [...u.preferences.preferredCategories],
        preferredTopics: [...u.preferences.preferredTopics],
      },
    });
  }
  let simulateDbError = false;

  const db = {
    collection: jest.fn((name: string) => {
      if (name !== "users") {
        throw new Error(`Unexpected collection: ${name}`);
      }
      return {
        findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
          if (simulateDbError) {
            throw new Error("Simulated MongoDB connection failure");
          }
          if (!filter._id) return null;
          const doc = users.get(filter._id.toHexString());
          return doc
            ? {
                ...doc,
                authProviders: [...doc.authProviders],
                preferences: {
                  ...doc.preferences,
                  preferredCategories: [...doc.preferences.preferredCategories],
                  preferredTopics: [...doc.preferences.preferredTopics],
                },
              }
            : null;
        }),
        findOneAndUpdate: jest.fn(
          async (
            filter: { _id: ObjectId },
            update: { $set?: Record<string, unknown> }
          ) => {
            if (simulateDbError) {
              throw new Error("Simulated MongoDB connection failure");
            }
            const existing = users.get(filter._id.toHexString());
            if (!existing) return null;
            const next = applyDotNotationSet(
              existing as unknown as Record<string, unknown>,
              update.$set ?? {}
            ) as unknown as UserDocument;
            users.set(filter._id.toHexString(), next);
            return {
              ...next,
              authProviders: [...next.authProviders],
              preferences: {
                ...next.preferences,
                preferredCategories: [...next.preferences.preferredCategories],
                preferredTopics: [...next.preferences.preferredTopics],
              },
            };
          }
        ),
      };
    }),
  } as unknown as Db;

  return {
    db,
    deleteUser: (id: ObjectId) => users.delete(id.toHexString()),
    getUser: (id: ObjectId) => users.get(id.toHexString()) ?? null,
    setSimulateDbError: (flag: boolean) => {
      simulateDbError = flag;
    },
  };
}

describe("Stage 6 Profile & Preferences APIs", () => {
  const config = loadEnvConfig({
    NODE_ENV: "development",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
  });

  function makeVerifiedUser(overrides?: Partial<UserDocument>): UserDocument {
    const now = new Date("2026-12-05T05:00:00.000Z");
    return {
      _id: new ObjectId(),
      email: "aarav@example.com",
      name: "Aarav Sharma",
      avatarUrl: null,
      passwordHash: "$2b$12$secretPasswordHashNeverExpose",
      authProviders: ["local"],
      googleId: "google-secret-sub-999",
      isEmailVerified: true,
      preferences: {
        preferredCategories: [...DEFAULT_USER_PREFERENCES.preferredCategories],
        defaultCategory: DEFAULT_USER_PREFERENCES.defaultCategory,
        preferredTopics: [...DEFAULT_USER_PREFERENCES.preferredTopics],
        theme: DEFAULT_USER_PREFERENCES.theme,
        summaryLength: DEFAULT_USER_PREFERENCES.summaryLength,
      },
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function buildStage6App(initialUsers: UserDocument[]) {
    const mongo = createUsersMongoMock(initialUsers);
    const app = createApp({
      authRouter: createAuthRouter({ db: mongo.db, config }),
      usersRouter: createUsersRouter({ db: mongo.db, config }),
    });
    return { app, mongo };
  }

  afterEach(() => {
    jest.useRealTimers();
  });

  describe("Route Mounting & Authentication", () => {
    it("mounts GET /api/auth/me, PATCH /api/users/me, and PATCH /api/users/me/preferences once on defaultApp", () => {
      const stack = (defaultApp as unknown as {
        _router?: {
          stack: Array<{
            regexp?: RegExp;
            handle?: { stack?: Array<{ route?: { path: string; methods: Record<string, boolean> } }> };
          }>;
        };
      })._router?.stack ?? [];

      const mountedRoutes: string[] = [];
      for (const layer of stack) {
        if (layer.handle?.stack) {
          const prefix = layer.regexp?.source.includes("users")
            ? "/api/users"
            : layer.regexp?.source.includes("auth")
              ? "/api/auth"
              : "";
          for (const sub of layer.handle.stack) {
            if (sub.route) {
              for (const method of Object.keys(sub.route.methods)) {
                mountedRoutes.push(
                  `${method.toUpperCase()} ${prefix}${sub.route.path}`
                );
              }
            }
          }
        }
      }

      expect(mountedRoutes.filter((r) => r === "GET /api/auth/me")).toHaveLength(1);
      expect(mountedRoutes.filter((r) => r === "PATCH /api/users/me")).toHaveLength(1);
      expect(
        mountedRoutes.filter((r) => r === "PATCH /api/users/me/preferences")
      ).toHaveLength(1);
    });

    it("rejects unauthenticated, invalid, expired, and refresh tokens with 401 on all three endpoints", async () => {
      const user = makeVerifiedUser();
      const { app } = buildStage6App([user]);

      const wrongConfig = loadEnvConfig({
        JWT_ACCESS_SECRET: "wrong-access-secret-minimum-32-characters-00",
        JWT_REFRESH_SECRET: "wrong-refresh-secret-minimum-32-characters-00",
      });
      const invalidSigToken = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        wrongConfig
      );
      const refreshAsBearer = signRefreshToken(
        { userId: user._id.toHexString(), familyId: "fam-1" },
        config
      );

      jest.useFakeTimers();
      jest.setSystemTime(new Date(Date.now() - 20 * 60 * 1000));
      const expiredToken = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      jest.useRealTimers();

      const endpoints = [
        () => request(app).get("/api/auth/me"),
        () => request(app).patch("/api/users/me").send({ name: "Updated Name" }),
        () =>
          request(app)
            .patch("/api/users/me/preferences")
            .send({ theme: "dark" }),
      ];

      for (const makeReq of endpoints) {
        expect((await makeReq()).status).toBe(401);
        expect(
          (await makeReq().set("Authorization", `Bearer ${invalidSigToken}`))
            .status
        ).toBe(401);
        expect(
          (await makeReq().set("Authorization", `Bearer ${expiredToken}`))
            .status
        ).toBe(401);
        expect(
          (await makeReq().set("Authorization", `Bearer ${refreshAsBearer}`))
            .status
        ).toBe(401);
      }
    });

    it("restricts profile and preference reads/updates strictly to req.user.id", async () => {
      const userA = makeVerifiedUser({ email: "a@example.com", name: "User A" });
      const userB = makeVerifiedUser({ email: "b@example.com", name: "User B" });
      const { app, mongo } = buildStage6App([userA, userB]);
      const { accessToken: tokenA } = issueAccessTokenForUser(userA, config);

      const attemptWithId = await request(app)
        .patch("/api/users/me")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ id: userB._id.toHexString(), name: "Hacked B" });
      expect(attemptWithId.status).toBe(400);
      expect(mongo.getUser(userB._id)?.name).toBe("User B");

      const validAUpdate = await request(app)
        .patch("/api/users/me")
        .set("Authorization", `Bearer ${tokenA}`)
        .query({ userId: userB._id.toHexString() })
        .send({ name: "Legit A" });
      expect(validAUpdate.status).toBe(200);
      expect(validAUpdate.body.user.id).toBe(userA._id.toHexString());
      expect(mongo.getUser(userA._id)?.name).toBe("Legit A");
      expect(mongo.getUser(userB._id)?.name).toBe("User B");
    });

    it("maps database unavailability cleanly to 503", async () => {
      const user = makeVerifiedUser();
      const { app, mongo } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);
      mongo.setSimulateDbError(true);

      const res = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);
      expect(res.status).toBe(503);
    });
  });

  describe("GET /api/auth/me", () => {
    it("returns sanitized PublicUser profile and preferences without sensitive fields", async () => {
      const user = makeVerifiedUser({
        avatarUrl: "https://example.com/avatar.png",
        preferences: {
          preferredCategories: ["Tech", "Finance"],
          defaultCategory: "Tech",
          preferredTopics: ["ai", "semiconductors"],
          theme: "dark",
          summaryLength: "detailed",
        },
      });
      const { app } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);

      const res = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);

      expect(res.status).toBe(200);
      expect(res.body.user).toEqual({
        id: user._id.toHexString(),
        email: "aarav@example.com",
        name: "Aarav Sharma",
        avatarUrl: "https://example.com/avatar.png",
        authProviders: ["local"],
        isEmailVerified: true,
        preferences: {
          preferredCategories: ["Tech", "Finance"],
          defaultCategory: "Tech",
          preferredTopics: ["ai", "semiconductors"],
          theme: "dark",
          summaryLength: "detailed",
        },
        createdAt: "2026-12-05T05:00:00.000Z",
        updatedAt: "2026-12-05T05:00:00.000Z",
      });
      expect(res.body.user).not.toHaveProperty("passwordHash");
      expect(res.body.user).not.toHaveProperty("googleId");
      expect(res.body.user).not.toHaveProperty("_id");
    });

    it("returns 404 when authenticated user no longer exists", async () => {
      const user = makeVerifiedUser();
      const { app, mongo } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);
      mongo.deleteUser(user._id);

      const res = await request(app)
        .get("/api/auth/me")
        .set("Authorization", `Bearer ${accessToken}`);

      expect(res.status).toBe(404);
    });
  });

  describe("PATCH /api/users/me", () => {
    it("updates valid name (with trim & HTML stripping) and avatarUrl (including null), updating updatedAt", async () => {
      const user = makeVerifiedUser();
      const { app, mongo } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);

      const resName = await request(app)
        .patch("/api/users/me")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ name: "  <b>Aarav S.</b>  " });

      expect(resName.status).toBe(200);
      expect(resName.body.message).toBe("Profile updated.");
      expect(resName.body.user.name).toBe("Aarav S.");
      expect(resName.body.user.avatarUrl).toBeNull();
      expect(new Date(resName.body.user.updatedAt).getTime()).toBeGreaterThan(
        user.updatedAt.getTime()
      );
      expect(resName.body.user).not.toHaveProperty("passwordHash");
      expect(resName.body.user).not.toHaveProperty("googleId");

      const resAvatar = await request(app)
        .patch("/api/users/me")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ avatarUrl: "https://cdn.example.com/avatar.png" });

      expect(resAvatar.status).toBe(200);
      expect(resAvatar.body.user.name).toBe("Aarav S.");
      expect(resAvatar.body.user.avatarUrl).toBe(
        "https://cdn.example.com/avatar.png"
      );

      const resClear = await request(app)
        .patch("/api/users/me")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ avatarUrl: null });

      expect(resClear.status).toBe(200);
      expect(resClear.body.user.avatarUrl).toBeNull();
      expect(mongo.getUser(user._id)?.avatarUrl).toBeNull();
    });

    it("rejects empty body, invalid name lengths, invalid avatar URLs, and immutable fields", async () => {
      const user = makeVerifiedUser();
      const { app, mongo } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);

      expect(
        (
          await request(app)
            .patch("/api/users/me")
            .set("Authorization", `Bearer ${accessToken}`)
            .send({})
        ).status
      ).toBe(400);

      for (const badName of ["A", "<b>X</b>", " ".repeat(5), "A".repeat(81)]) {
        expect(
          (
            await request(app)
              .patch("/api/users/me")
              .set("Authorization", `Bearer ${accessToken}`)
              .send({ name: badName })
          ).status
        ).toBe(400);
      }

      for (const badUrl of [
        "",
        "not-a-url",
        "javascript:alert(1)",
        "ftp://example.com/a.png",
        `https://example.com/${"a".repeat(490)}.png`,
      ]) {
        expect(
          (
            await request(app)
              .patch("/api/users/me")
              .set("Authorization", `Bearer ${accessToken}`)
              .send({ avatarUrl: badUrl })
          ).status
        ).toBe(400);
      }

      const immutablePayloads = [
        { email: "attacker@example.com" },
        { isEmailVerified: false },
        { authProviders: ["google"] },
        { googleId: "hijack-sub" },
        { passwordHash: "fake-hash" },
        { _id: new ObjectId().toHexString() },
        { name: "Valid Name", email: "attacker@example.com" },
      ];
      for (const payload of immutablePayloads) {
        const res = await request(app)
          .patch("/api/users/me")
          .set("Authorization", `Bearer ${accessToken}`)
          .send(payload);
        expect(res.status).toBe(400);
      }

      const persisted = mongo.getUser(user._id)!;
      expect(persisted.email).toBe("aarav@example.com");
      expect(persisted.isEmailVerified).toBe(true);
      expect(persisted.authProviders).toEqual(["local"]);
      expect(persisted.googleId).toBe("google-secret-sub-999");
      expect(persisted.passwordHash).toBe("$2b$12$secretPasswordHashNeverExpose");
    });
  });

  describe("PATCH /api/users/me/preferences", () => {
    it("updates all preference fields, deduplicates topics safely, and preserves unspecified fields on partial updates", async () => {
      const user = makeVerifiedUser();
      const { app, mongo } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);

      const fullRes = await request(app)
        .patch("/api/users/me/preferences")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({
          preferredCategories: ["Tech", "Finance", "Sports"],
          defaultCategory: "Finance",
          preferredTopics: [
            "  artificial intelligence  ",
            "Artificial Intelligence",
            "semiconductors",
          ],
          theme: "dark",
          summaryLength: "detailed",
        });

      expect(fullRes.status).toBe(200);
      expect(fullRes.body).toEqual({
        message: "Preferences updated.",
        preferences: {
          preferredCategories: ["Tech", "Finance", "Sports"],
          defaultCategory: "Finance",
          preferredTopics: ["artificial intelligence", "semiconductors"],
          theme: "dark",
          summaryLength: "detailed",
        },
      });

      const partialRes = await request(app)
        .patch("/api/users/me/preferences")
        .set("Authorization", `Bearer ${accessToken}`)
        .send({ summaryLength: "short" });

      expect(partialRes.status).toBe(200);
      expect(partialRes.body.preferences).toEqual({
        preferredCategories: ["Tech", "Finance", "Sports"],
        defaultCategory: "Finance",
        preferredTopics: ["artificial intelligence", "semiconductors"],
        theme: "dark",
        summaryLength: "short",
      });
      expect(
        mongo.getUser(user._id)!.updatedAt.getTime()
      ).toBeGreaterThan(user.updatedAt.getTime());
    });

    it("rejects empty body, unknown fields, invalid categories/duplicates, invalid enums, and out-of-bounds topics", async () => {
      const user = makeVerifiedUser();
      const { app } = buildStage6App([user]);
      const { accessToken } = issueAccessTokenForUser(user, config);

      const invalidPayloads = [
        {},
        { unknownField: "nope" },
        { preferredCategories: [] },
        { preferredCategories: ["Gaming"] },
        { preferredCategories: ["Tech", "Tech"] },
        { defaultCategory: "Entertainment" },
        { theme: "midnight" },
        { summaryLength: "ultra" },
        { preferredTopics: Array.from({ length: 16 }, (_, i) => `topic-${i}`) },
        { preferredTopics: ["a"] },
        { preferredTopics: ["  x  "] },
        { preferredTopics: ["t".repeat(41)] },
      ];

      for (const payload of invalidPayloads) {
        const res = await request(app)
          .patch("/api/users/me/preferences")
          .set("Authorization", `Bearer ${accessToken}`)
          .send(payload);
        expect(res.status).toBe(400);
      }
    });
  });
});
