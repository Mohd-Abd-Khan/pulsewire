import type { Socket } from "net";
import { Db, ObjectId } from "mongodb";
import request from "supertest";
import { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { createAuthRateLimiters } from "../src/middleware/rateLimit.middleware";
import { Article } from "../src/models/news.model";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import { createAiRouter } from "../src/routes/ai.routes";
import { createAuthRouter } from "../src/routes/auth.routes";
import { createNewsRouter } from "../src/routes/news.routes";
import {
  bootstrapDatabaseAndIndexes,
  createGracefulShutdownHandler,
  startServer,
} from "../src/server";
import { createAiClient } from "../src/services/aiClient.service";
import { ArticleCache } from "../src/services/articleCache.service";
import { buildArticleId } from "../src/utils/articleNormalization";
import { signAccessToken } from "../src/utils/jwt";

function makeMinimalUserDb(user: UserDocument): Db {
  return {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
            if (filter._id && filter._id.equals(user._id)) {
              return user;
            }
            return null;
          }),
        };
      }
      return {
        findOne: jest.fn(async () => null),
      };
    }),
  } as unknown as Db;
}

describe("Phase 1 Security Hardening, Startup Bootstrap, Shutdown & Article Recovery", () => {
  const baseConfig = loadEnvConfig({
    NODE_ENV: "development",
    TRUST_PROXY: "false",
    RATE_LIMIT_STORE: "memory",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
    GOOGLE_CLIENT_ID: "test-google-client-id",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret",
    GOOGLE_CALLBACK_URL: "http://localhost:5000/api/auth/google/callback",
    FRONTEND_URL: "http://localhost:5173",
    OAUTH_TX_SECRET: "oauth-tx-secret-minimum-32-chars-01234",
    AI_SERVICE_URL: "http://127.0.0.1:8000",
    AI_INTERNAL_SECRET: "shared-internal-ai-secret-32chars!",
  });

  function makeVerifiedUser(): UserDocument {
    const now = new Date("2026-12-15T12:00:00.000Z");
    return {
      _id: new ObjectId(),
      email: "hardening@example.com",
      name: "Security Tester",
      avatarUrl: null,
      passwordHash: "$2b$12$hash",
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: true,
      preferences: { ...DEFAULT_USER_PREFERENCES },
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
    };
  }

  describe("Helmet, Trust Proxy & Auth Rate Limiters", () => {
    it("configures TRUST_PROXY safely and ignores spoofed X-Forwarded-For when TRUST_PROXY=false", async () => {
      expect(() =>
        loadEnvConfig({ TRUST_PROXY: "invalid-proxy!" })
      ).toThrow(/TRUST_PROXY/);

      const untrustedConfig = loadEnvConfig({
        ...process.env,
        TRUST_PROXY: "false",
        RATE_LIMIT_STORE: "memory",
        JWT_ACCESS_SECRET: baseConfig.jwtAccessSecret,
        JWT_REFRESH_SECRET: baseConfig.jwtRefreshSecret,
      });
      const trustedConfig = loadEnvConfig({
        ...process.env,
        TRUST_PROXY: "1",
        RATE_LIMIT_STORE: "memory",
        JWT_ACCESS_SECRET: baseConfig.jwtAccessSecret,
        JWT_REFRESH_SECRET: baseConfig.jwtRefreshSecret,
      });

      expect(untrustedConfig.trustProxy).toBe(false);
      expect(trustedConfig.trustProxy).toBe(1);

      const db = makeMinimalUserDb(makeVerifiedUser());
      const appUntrusted = createApp({
        config: untrustedConfig,
        authRouter: createAuthRouter({
          db,
          config: untrustedConfig,
          rateLimiters: createAuthRateLimiters({
            config: untrustedConfig,
            limits: { refresh: 1 },
          }),
        }),
      });
      // Even with changing X-Forwarded-For, TRUST_PROXY=false buckets by socket IP -> 2nd request hits 429
      await request(appUntrusted)
        .post("/api/auth/refresh")
        .set("X-Forwarded-For", "198.51.100.1")
        .expect(401);
      await request(appUntrusted)
        .post("/api/auth/refresh")
        .set("X-Forwarded-For", "198.51.100.2")
        .expect(429);

      // With TRUST_PROXY=1, distinct client X-Forwarded-For IPs get separate buckets
      const appTrusted = createApp({
        config: trustedConfig,
        authRouter: createAuthRouter({
          db,
          config: trustedConfig,
          rateLimiters: createAuthRateLimiters({
            config: trustedConfig,
            limits: { refresh: 1 },
          }),
        }),
      });
      await request(appTrusted)
        .post("/api/auth/refresh")
        .set("X-Forwarded-For", "198.51.100.10")
        .expect(401);
      await request(appTrusted)
        .post("/api/auth/refresh")
        .set("X-Forwarded-For", "198.51.100.20")
        .expect(401);
      await request(appTrusted)
        .post("/api/auth/refresh")
        .set("X-Forwarded-For", "198.51.100.20")
        .expect(429);
    });

    it("enforces rate limits on /api/auth/refresh, /api/auth/google, and /api/auth/google/callback without blocking normal flows", async () => {
      const db = makeMinimalUserDb(makeVerifiedUser());
      const app = createApp({
        config: baseConfig,
        authRouter: createAuthRouter({
          db,
          config: baseConfig,
          rateLimiters: createAuthRateLimiters({
            config: baseConfig,
            limits: {
              refresh: 2,
              googleStart: 2,
              googleCallback: 2,
            },
          }),
        }),
      });

      // Security headers from Helmet present
      const firstGoogle = await request(app).get("/api/auth/google");
      expect(firstGoogle.status).toBe(302);
      expect(firstGoogle.headers["x-content-type-options"]).toBe("nosniff");
      expect(firstGoogle.headers["referrer-policy"]).toBe("no-referrer");

      await request(app).get("/api/auth/google").expect(302);
      await request(app).get("/api/auth/google").expect(429);

      await request(app).get("/api/auth/google/callback").expect(401);
      await request(app).get("/api/auth/google/callback").expect(401);
      await request(app).get("/api/auth/google/callback").expect(429);

      await request(app).post("/api/auth/refresh").expect(401);
      await request(app).post("/api/auth/refresh").expect(401);
      await request(app).post("/api/auth/refresh").expect(429);
    });
  });

  describe("MongoDB Startup Index Bootstrap & Graceful Shutdown", () => {
    it("connects MongoDB and ensures auth + user-data indexes BEFORE HTTP server begins listening", async () => {
      const events: string[] = [];
      const fakeDb = {} as Db;
      const cfg = loadEnvConfig({
        PORT: "5099",
        MONGODB_URI: "mongodb+srv://cluster.example.net/db",
        MONGODB_DB_NAME: "news_aggregator",
      });

      const expressMock = {
        listen: jest.fn((_port: number, cb: () => void) => {
          events.push("http_listen");
          cb();
          return {
            on: jest.fn(),
            close: jest.fn((done: () => void) => done()),
          };
        }),
      };

      await startServer({
        expressApp: expressMock as unknown as ReturnType<typeof createApp>,
        config: cfg,
        connectDb: async () => {
          events.push("db_connect");
          return fakeDb;
        },
        ensureAuth: async () => {
          events.push("ensure_auth_indexes");
          return { created: [], existing: [] };
        },
        ensureUserData: async () => {
          events.push("ensure_user_data_indexes");
          return { created: [], existing: [] };
        },
      });

      expect(events).toEqual([
        "db_connect",
        "ensure_auth_indexes",
        "ensure_user_data_indexes",
        "http_listen",
      ]);
    });

    it("fails startup clearly before accepting HTTP connections if index bootstrap fails", async () => {
      const cfg = loadEnvConfig({
        PORT: "5099",
        MONGODB_URI: "mongodb+srv://cluster.example.net/db",
      });

      await expect(
        bootstrapDatabaseAndIndexes({
          config: cfg,
          connectDb: async () => ({} as Db),
          ensureAuth: async () => {
            throw new Error("Conflicting uniq_user_email index");
          },
          ensureUserData: async () => ({ created: [], existing: [] }),
        })
      ).rejects.toThrow(/uniq_user_email/);
    });

    it("executes idempotent graceful shutdown and force-closes lingering sockets after bounded timeout", async () => {
      const closeCbHolder: Array<((err?: Error) => void) | undefined> = [];
      const closeAllMock = jest.fn();
      const destroyMock = jest.fn();
      const exitMock = jest.fn();
      const disconnectMock = jest.fn(async () => undefined);

      const sockets = new Set<Socket>([
        { destroy: destroyMock } as unknown as Socket,
      ]);

      // Clean shutdown path
      const cleanHandler = createGracefulShutdownHandler({
        server: {
          close: jest.fn((cb?: (err?: Error) => void) => {
            cb?.();
            return {} as never;
          }),
        },
        sockets: new Set(),
        disconnectDb: disconnectMock,
        exit: exitMock,
        timeoutMs: 200,
      });

      await cleanHandler("SIGTERM");
      await cleanHandler("SIGINT"); // Repeated signal ignored
      expect(disconnectMock).toHaveBeenCalledTimes(1);
      expect(exitMock).toHaveBeenCalledWith(0);

      // Timeout force-close path
      const timeoutExit = jest.fn();
      const stalledHandler = createGracefulShutdownHandler({
        server: {
          close: jest.fn((cb?: (err?: Error) => void) => {
            closeCbHolder.push(cb);
            return {} as never;
          }),
          closeAllConnections: closeAllMock,
        },
        sockets,
        disconnectDb: disconnectMock,
        exit: timeoutExit,
        timeoutMs: 25,
      });

      const shutdownPromise = stalledHandler("SIGTERM");
      await new Promise((r) => setTimeout(r, 60));
      expect(closeAllMock).toHaveBeenCalledTimes(1);
      expect(destroyMock).toHaveBeenCalledTimes(1);
      expect(timeoutExit).toHaveBeenCalledWith(1);
      closeCbHolder[0]?.();
      await shutdownPromise;
    });
  });

  describe("Article Resolution Recovery After Express Restart", () => {
    it("recovers unbookmarked indexed articles from Python Chroma metadata when ArticleCache is empty after Express restart", async () => {
      const user = makeVerifiedUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        baseConfig
      );
      const db = makeMinimalUserDb(user);

      const liveUrl = "https://reuters.com/technology/restart-recovery-story";
      const canonicalId = buildArticleId(liveUrl);
      const indexedArticle: Article = {
        id: canonicalId,
        title: "Quantum Optical Transceivers Enter Production",
        description: "New optical interconnects reduce cluster power overhead.",
        content: "Manufacturing partners confirmed volume shipments this quarter.",
        imageUrl: "https://cdn.example.com/optical.jpg",
        source: "Reuters",
        author: "Staff",
        publishedAt: "2026-12-15T09:00:00Z",
        category: "Tech",
        url: liveUrl,
        hasFullContent: false,
      };

      const fetchMock = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = String(input);
        const headers = (init?.headers ?? {}) as Record<string, string>;
        expect(headers["X-Internal-Secret"]).toBe(baseConfig.aiInternalSecret);

        if (url.endsWith(`/internal/articles/${canonicalId}`)) {
          return new Response(JSON.stringify(indexedArticle), { status: 200 });
        }
        if (url.endsWith("/internal/articles/tampered-id-0001")) {
          // Simulates tampered URL/ID mismatch that Express must reject
          return new Response(
            JSON.stringify({
              ...indexedArticle,
              id: "tampered-id-0001",
              url: "https://reuters.com/different-url",
            }),
            { status: 200 }
          );
        }
        if (url.endsWith("/internal/ai/ask-article")) {
          const body = JSON.parse(String(init?.body));
          expect(body.article.id).toBe(canonicalId);
          expect(body.article.title).toBe(indexedArticle.title);
          return new Response(
            JSON.stringify({
              articleId: canonicalId,
              question: body.question,
              answer: "Optical interconnects cut cluster power overhead [Reuters].",
              grounded: true,
              insufficientEvidence: false,
              mode: "gemini-direct",
              retrievalMode: "direct-context",
              citations: [
                {
                  articleId: canonicalId,
                  title: indexedArticle.title,
                  source: indexedArticle.source,
                  url: indexedArticle.url,
                  publishedAt: indexedArticle.publishedAt,
                  category: indexedArticle.category,
                },
              ],
              hasFullContent: false,
              limitations: "Preview only",
              disclaimer: "Grounded by Gemini.",
              evaluation: {
                retrievedChunks: 0,
                uniqueArticles: 1,
                maxSimilarity: null,
                meanSimilarity: null,
                groundingOverlapRatio: 0.9,
                citationCount: 1,
                promptInjectionDetected: false,
                contextChars: 120,
              },
            }),
            { status: 200 }
          );
        }
        return new Response(JSON.stringify({ detail: "Not found" }), {
          status: 404,
        });
      }) as unknown as typeof fetch;

      const emptyCacheAfterRestart = new ArticleCache();
      const aiClient = createAiClient({ config: baseConfig, fetchFn: fetchMock });

      const app = createApp({
        config: baseConfig,
        newsRouter: createNewsRouter({
          config: baseConfig,
          db,
          articleCache: emptyCacheAfterRestart,
          aiClient,
        }),
        aiRouter: createAiRouter({
          config: baseConfig,
          db,
          articleCache: emptyCacheAfterRestart,
          aiClient,
        }),
      });

      // Before recovery, cache is completely empty (simulating Express restart)
      expect(emptyCacheAfterRestart.size()).toBe(0);

      // User still has article open in browser and clicks Ask the Article -> recovers cleanly!
      const askRes = await request(app)
        .post("/api/ai/ask-article")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: canonicalId, question: "What changed?" });
      expect(askRes.status).toBe(200);
      expect(askRes.body.answer).toContain("Optical interconnects");
      // Recovered article re-warms ArticleCache for subsequent clicks
      expect(emptyCacheAfterRestart.get(canonicalId)).not.toBeNull();

      // Clear cache again and verify GET /api/news/:id also recovers from persistent Chroma metadata
      emptyCacheAfterRestart.clear();
      const detailRes = await request(app).get(`/api/news/${canonicalId}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.title).toBe(indexedArticle.title);

      // URL/ID hash mismatch rejected cleanly (404)
      emptyCacheAfterRestart.clear();
      await request(app)
        .post("/api/ai/ask-article")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: "tampered-id-0001", question: "Verify integrity?" })
        .expect(404);
    });
  });
});
