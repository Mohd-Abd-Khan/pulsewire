import { Db, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig, validateAiServiceConfig } from "../src/config/env";
import { createAiRateLimiter } from "../src/middleware/aiRateLimit.middleware";
import { Article } from "../src/models/news.model";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import {
  BOOKMARKS_COLLECTION,
  SavedArticleRecord,
} from "../src/models/userData.model";
import { createAiRouter } from "../src/routes/ai.routes";
import { createAiClient } from "../src/services/aiClient.service";
import { ArticleCache } from "../src/services/articleCache.service";
import { createNewsService } from "../src/services/news.service";
import { buildArticleId } from "../src/utils/articleNormalization";
import { signAccessToken } from "../src/utils/jwt";

function makeAiTestMongo(options?: {
  users?: UserDocument[];
  bookmarks?: SavedArticleRecord[];
}) {
  const users = new Map<string, UserDocument>();
  for (const user of options?.users ?? []) {
    users.set(user._id.toHexString(), user);
  }
  const bookmarks = [...(options?.bookmarks ?? [])];

  return {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
            if (!filter._id) return null;
            return users.get(filter._id.toHexString()) ?? null;
          }),
        };
      }
      if (name === BOOKMARKS_COLLECTION) {
        return {
          findOne: jest.fn(
            async (filter: { userId?: string; articleId?: string }) =>
              bookmarks.find(
                (b) =>
                  b.userId === filter.userId && b.articleId === filter.articleId
              ) ?? null
          ),
        };
      }
      return {
        findOne: jest.fn(async () => null),
      };
    }),
  } as unknown as Db;
}

describe("Module 4 Express AI + RAG Integration", () => {
  const config = loadEnvConfig({
    NODE_ENV: "development",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
    AI_SERVICE_URL: "http://127.0.0.1:8000",
    AI_INTERNAL_SECRET: "super-secret-internal-ai-token-32chars!",
    AI_REQUEST_TIMEOUT_MS: "5000",
    AI_RATE_LIMIT_WINDOW_MS: "60000",
    AI_RATE_LIMIT_MAX_REQUESTS: "20",
  });

  function makeUser(overrides?: Partial<UserDocument>): UserDocument {
    const now = new Date("2026-12-05T12:00:00.000Z");
    return {
      _id: new ObjectId(),
      email: "analyst@example.com",
      name: "Analyst User",
      avatarUrl: null,
      passwordHash: "$2b$12$hash",
      authProviders: ["local"],
      googleId: null,
      isEmailVerified: true,
      preferences: {
        ...DEFAULT_USER_PREFERENCES,
        summaryLength: "detailed",
      },
      lastLoginAt: now,
      createdAt: now,
      updatedAt: now,
      ...overrides,
    };
  }

  function makeArticle(url: string, title: string, category = "Tech"): Article {
    return {
      id: buildArticleId(url),
      title,
      description: `Overview of ${title}.`,
      content: `Detailed trusted server report on ${title}.`,
      imageUrl: "https://cdn.example.com/img.jpg",
      source: "PulseWire Daily",
      author: "Editorial Team",
      publishedAt: "2026-12-05T11:00:00Z",
      category,
      url,
      hasFullContent: false,
    };
  }

  function buildAiTestApp(options?: {
    users?: UserDocument[];
    bookmarks?: SavedArticleRecord[];
    cachedArticles?: Article[];
    fetchFn?: typeof fetch;
    customConfig?: ReturnType<typeof loadEnvConfig>;
  }) {
    const activeConfig = options?.customConfig ?? config;
    const db = makeAiTestMongo({
      users: options?.users,
      bookmarks: options?.bookmarks,
    });
    const articleCache = new ArticleCache();
    if (options?.cachedArticles?.length) {
      articleCache.putMany(options.cachedArticles);
    }

    const aiClient = createAiClient({
      config: activeConfig,
      fetchFn: options?.fetchFn,
    });

    const app = createApp({
      aiRouter: createAiRouter({
        db,
        config: activeConfig,
        articleCache,
        aiClient,
        aiRateLimiter: createAiRateLimiter(activeConfig),
      }),
    });

    return { app, articleCache, db };
  }

  it("mounts /api/ai/health, /api/ai/ask-article, /api/ai/discover, and /api/ai/summarize on defaultApp", () => {
    const stack =
      (
        defaultApp as unknown as {
          _router?: {
            stack: Array<{
              regexp?: RegExp;
              handle?: {
                stack?: Array<{
                  route?: { path: string; methods: Record<string, boolean> };
                }>;
              };
            }>;
          };
        }
      )._router?.stack ?? [];

    const aiRoutes: string[] = [];
    for (const layer of stack) {
      if (!layer.handle?.stack) continue;
      if (!layer.regexp?.source.includes("ai")) continue;
      for (const sub of layer.handle.stack) {
        if (!sub.route) continue;
        for (const method of Object.keys(sub.route.methods)) {
          if (sub.route.methods[method]) {
            aiRoutes.push(`${method.toUpperCase()} /api/ai${sub.route.path}`);
          }
        }
      }
    }

    expect(aiRoutes).toEqual(
      expect.arrayContaining([
        "GET /api/ai/health",
        "POST /api/ai/ask-article",
        "POST /api/ai/discover",
        "POST /api/ai/summarize",
      ])
    );
  });

  it("validates AI configuration lazily without blocking startup", () => {
    const emptyCfg = loadEnvConfig({ NODE_ENV: "development" });
    expect(emptyCfg.aiServiceUrl).toBe("");
    expect(() => validateAiServiceConfig(emptyCfg)).toThrow(/AI_SERVICE_URL/);

    expect(() => validateAiServiceConfig(config)).not.toThrow();
  });

  it("requires valid JWT authentication across all 4 AI endpoints", async () => {
    const { app } = buildAiTestApp();

    await request(app).get("/api/ai/health").expect(401);
    await request(app)
      .post("/api/ai/ask-article")
      .send({ articleId: "a1", question: "Main point?" })
      .expect(401);
    await request(app)
      .post("/api/ai/discover")
      .send({ query: "AI chips" })
      .expect(401);
    await request(app)
      .post("/api/ai/summarize")
      .send({ articleId: "a1" })
      .expect(401);
  });

  it("resolves server-side article, forwards X-Internal-Secret, honors user summaryLength, and validates payloads", async () => {
    const user = makeUser();
    const otherUser = makeUser({ email: "other@example.com" });
    const token = signAccessToken(
      { userId: user._id.toHexString(), email: user.email },
      config
    );

    const cachedArt = makeArticle(
      "https://example.com/tech/server-cached",
      "Server Cached Tech Story"
    );
    const savedArt = makeArticle(
      "https://example.com/finance/user-saved",
      "User Saved Finance Story",
      "Finance"
    );
    const privateOtherArt = makeArticle(
      "https://example.com/private/other-user",
      "Other User Private Bookmark"
    );

    const fetchSpy = jest.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;

      if (url.startsWith("http://127.0.0.1:8000/internal/")) {
        expect(headers["X-Internal-Secret"]).toBe(config.aiInternalSecret);
      }

      if (url.endsWith("/internal/ai/ask-article")) {
        const body = JSON.parse(String(init?.body));
        expect(body.article.title).toBe("Server Cached Tech Story");
        return new Response(
          JSON.stringify({
            articleId: body.article.id,
            question: body.question,
            answer: "Server verified answer [Server Cached Tech Story].",
            grounded: true,
            insufficientEvidence: false,
            mode: "gemini-direct",
            retrievalMode: "direct-context",
            citations: [
              {
                articleId: body.article.id,
                title: body.article.title,
                source: body.article.source,
                url: body.article.url,
                publishedAt: body.article.publishedAt,
                category: body.article.category,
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
              groundingOverlapRatio: 0.8,
              citationCount: 1,
              promptInjectionDetected: false,
              contextChars: 120,
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/internal/ai/summarize")) {
        const body = JSON.parse(String(init?.body));
        expect(body.article.id).toBe(savedArt.id);
        expect(body.summaryLength).toBe("detailed");
        return new Response(
          JSON.stringify({
            articleId: body.article.id,
            bullets: ["B1", "B2", "B3", "B4", "B5"],
            summary: "Detailed summary.",
            summaryLength: "detailed",
            mode: "gemini",
            isFallback: false,
            hasFullContent: false,
            limitations: null,
            disclaimer: "Generated by Gemini.",
            citations: [],
            evaluation: {
              retrievedChunks: 0,
              uniqueArticles: 1,
              maxSimilarity: null,
              meanSimilarity: null,
              groundingOverlapRatio: 0.75,
              citationCount: 1,
              promptInjectionDetected: false,
              contextChars: 100,
            },
          }),
          { status: 200 }
        );
      }

      if (url.endsWith("/internal/ai/discover")) {
        const body = JSON.parse(String(init?.body));
        expect(body.seedArticles.length).toBeGreaterThanOrEqual(1);
        return new Response(
          JSON.stringify({
            query: body.query,
            answer: "Found relevant coverage in [Server Cached Tech Story].",
            explanation: "Found relevant coverage in [Server Cached Tech Story].",
            interpretedCategory: "Tech",
            extractedKeywords: ["cached", "tech"],
            searchQueryUsed: "cached tech",
            articles: [cachedArt],
            citations: [
              {
                articleId: cachedArt.id,
                title: cachedArt.title,
                source: cachedArt.source,
                url: cachedArt.url,
                publishedAt: cachedArt.publishedAt,
                category: cachedArt.category,
                snippet: cachedArt.description,
                relevanceScore: 0.91,
              },
            ],
            insufficientEvidence: false,
            totalResults: 1,
            provider: "gemini-rag",
            mode: "gemini-rag",
            evaluation: {
              retrievedChunks: 1,
              uniqueArticles: 1,
              maxSimilarity: 0.91,
              meanSimilarity: 0.91,
              groundingOverlapRatio: 0.8,
              citationCount: 1,
              promptInjectionDetected: false,
              contextChars: 140,
            },
          }),
          { status: 200 }
        );
      }

      return new Response(
        JSON.stringify({
          status: "ok",
          service: "pulsewire-ai-service",
          version: "1.0.0",
          embeddingModel: "all-MiniLM-L6-v2",
          geminiModel: "gemini-2.5-flash",
          geminiConfigured: true,
          internalSecretConfigured: true,
          chromaReady: true,
          indexedChunksCount: 2,
          indexedArticlesCount: 1,
          timestamp: "2026-12-05T12:00:00Z",
        }),
        { status: 200 }
      );
    }) as unknown as typeof fetch;

    const { app } = buildAiTestApp({
      users: [user, otherUser],
      bookmarks: [
        {
          userId: user._id.toHexString(),
          articleId: savedArt.id,
          article: savedArt,
          savedAt: "2026-12-05T10:00:00Z",
        },
        {
          userId: otherUser._id.toHexString(),
          articleId: privateOtherArt.id,
          article: privateOtherArt,
          savedAt: "2026-12-05T10:00:00Z",
        },
      ],
      cachedArticles: [cachedArt],
      fetchFn: fetchSpy,
    });

    // Reject client attempt to inject raw articleContext or userId
    await request(app)
      .post("/api/ai/ask-article")
      .set("Authorization", `Bearer ${token}`)
      .send({
        articleId: cachedArt.id,
        question: "What happened?",
        articleContext: { title: "Malicious" },
      })
      .expect(400);

    // Reject unknown / another user's private bookmark -> 404 (never falls back to client text)
    await request(app)
      .post("/api/ai/ask-article")
      .set("Authorization", `Bearer ${token}`)
      .send({
        articleId: privateOtherArt.id,
        question: "What happened?",
      })
      .expect(404);

    // Ask cached article -> 200
    const askRes = await request(app)
      .post("/api/ai/ask-article")
      .set("Authorization", `Bearer ${token}`)
      .send({ articleId: cachedArt.id, question: "Summarize key facts" });
    expect(askRes.status).toBe(200);
    expect(askRes.body.answer).toContain("Server Cached Tech Story");

    // Summarize user's MongoDB bookmarked article -> honors detailed preference
    const sumRes = await request(app)
      .post("/api/ai/summarize")
      .set("Authorization", `Bearer ${token}`)
      .send({ articleId: savedArt.id });
    expect(sumRes.status).toBe(200);
    expect(sumRes.body.summaryLength).toBe("detailed");
    expect(sumRes.body.bullets).toHaveLength(5);

    // Discover RAG -> 200
    const discRes = await request(app)
      .post("/api/ai/discover")
      .set("Authorization", `Bearer ${token}`)
      .send({ query: "Find tech server news", category: "Tech" });
    expect(discRes.status).toBe(200);
    expect(discRes.body.citations).toHaveLength(1);

    // Diagnostics /api/ai/health -> 200
    const healthRes = await request(app)
      .get("/api/ai/health")
      .set("Authorization", `Bearer ${token}`);
    expect(healthRes.status).toBe(200);
    expect(healthRes.body.status).toBe("ok");
    expect(healthRes.body.reachable).toBe(true);
  });

  it("handles AI timeout, unavailable service, secret redaction, and per-user rate limit safely without breaking news feeds", async () => {
    const user = makeUser();
    const token = signAccessToken(
      { userId: user._id.toHexString(), email: user.email },
      config
    );
    const art = makeArticle("https://example.com/outage/story", "Outage Story");

    // 1. Timeout -> 504
    const timeoutApp = buildAiTestApp({
      users: [user],
      cachedArticles: [art],
      fetchFn: jest.fn(async () => {
        const err = new Error("Aborted");
        err.name = "AbortError";
        throw err;
      }) as unknown as typeof fetch,
    }).app;

    const timeoutRes = await request(timeoutApp)
      .post("/api/ai/ask-article")
      .set("Authorization", `Bearer ${token}`)
      .send({ articleId: art.id, question: "Status?" });
    expect(timeoutRes.status).toBe(504);
    expect(JSON.stringify(timeoutRes.body)).not.toContain(
      config.aiInternalSecret
    );

    // 2. Python 401 secret error -> maps to 503 without leaking secret
    const authFailApp = buildAiTestApp({
      users: [user],
      cachedArticles: [art],
      fetchFn: jest.fn(async () =>
        new Response(
          JSON.stringify({ detail: `Rejected ${config.aiInternalSecret}` }),
          { status: 401 }
        )
      ) as unknown as typeof fetch,
    }).app;

    const authFailRes = await request(authFailApp)
      .post("/api/ai/summarize")
      .set("Authorization", `Bearer ${token}`)
      .send({ articleId: art.id });
    expect(authFailRes.status).toBe(503);
    expect(JSON.stringify(authFailRes.body)).not.toContain(
      config.aiInternalSecret
    );

    // 3. Normal news feed still succeeds even when Python AI service is offline
    const unreachableAiClient = createAiClient({
      config,
      fetchFn: jest.fn(async () => {
        throw new Error("ECONNREFUSED");
      }) as unknown as typeof fetch,
    });
    const newsService = createNewsService({
      config: loadEnvConfig({
        NODE_ENV: "development",
        GNEWS_API_KEY: "mock-gnews-key",
        AI_SERVICE_URL: config.aiServiceUrl,
        AI_INTERNAL_SECRET: config.aiInternalSecret,
      }),
      aiClient: unreachableAiClient,
      gnewsProvider: {
        fetchTopHeadlines: jest.fn(async () => ({
          articles: [art],
          totalResults: 1,
        })),
        clearCache: jest.fn(),
        getFeedCacheSize: jest.fn(() => 0),
      },
    });
    const feed = await newsService.getCategoryNewsFeed({
      category: "Tech",
      page: 1,
      limit: 5,
    });
    expect(feed.articles).toHaveLength(1);

    // 4. Per-user AI rate limit returns 429
    const strictLimitCfg = loadEnvConfig({
      NODE_ENV: "development",
      JWT_ACCESS_SECRET: config.jwtAccessSecret,
      JWT_REFRESH_SECRET: config.jwtRefreshSecret,
      JWT_ISSUER: config.jwtIssuer,
      JWT_AUDIENCE: config.jwtAudience,
      AI_SERVICE_URL: config.aiServiceUrl,
      AI_INTERNAL_SECRET: config.aiInternalSecret,
      AI_RATE_LIMIT_MAX_REQUESTS: "2",
      AI_RATE_LIMIT_WINDOW_MS: "60000",
    });
    const limitedApp = buildAiTestApp({
      users: [user],
      cachedArticles: [art],
      customConfig: strictLimitCfg,
      fetchFn: jest.fn(async () =>
        new Response(
          JSON.stringify({
            query: "q",
            answer: "a",
            explanation: "a",
            interpretedCategory: null,
            extractedKeywords: [],
            searchQueryUsed: "q",
            articles: [],
            citations: [],
            insufficientEvidence: true,
            totalResults: 0,
            provider: "gemini-rag",
            mode: "gemini-rag-insufficient",
            evaluation: {
              retrievedChunks: 0,
              uniqueArticles: 0,
              maxSimilarity: null,
              meanSimilarity: null,
              groundingOverlapRatio: 0,
              citationCount: 0,
              promptInjectionDetected: false,
              contextChars: 0,
            },
          }),
          { status: 200 }
        )
      ) as unknown as typeof fetch,
    }).app;

    await request(limitedApp)
      .post("/api/ai/discover")
      .set("Authorization", `Bearer ${token}`)
      .send({ query: "first query" })
      .expect(200);
    await request(limitedApp)
      .post("/api/ai/discover")
      .set("Authorization", `Bearer ${token}`)
      .send({ query: "second query" })
      .expect(200);
    await request(limitedApp)
      .post("/api/ai/discover")
      .set("Authorization", `Bearer ${token}`)
      .send({ query: "third query" })
      .expect(429);
  });
});
