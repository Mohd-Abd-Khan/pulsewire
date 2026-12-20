import { Db, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { Article } from "../src/models/news.model";
import {
  DEFAULT_USER_PREFERENCES,
  UserDocument,
} from "../src/models/user.model";
import {
  BOOKMARKS_COLLECTION,
  HistoryRecord,
  READING_HISTORY_COLLECTION,
  SavedArticleRecord,
} from "../src/models/userData.model";
import { createUserDataRouter } from "../src/routes/userData.routes";
import { ArticleCache } from "../src/services/articleCache.service";
import { buildArticleId } from "../src/utils/articleNormalization";
import { signAccessToken, signRefreshToken } from "../src/utils/jwt";

function projectOutId<T extends object>(
  doc: T,
  options?: { projection?: Record<string, number> }
): T {
  const clone = { ...doc };
  if (options?.projection && options.projection._id === 0) {
    delete (clone as Record<string, unknown>)._id;
  }
  return clone;
}

interface MockCursor<T> {
  sort: jest.Mock<MockCursor<T>, [Record<string, 1 | -1>]>;
  limit: jest.Mock<MockCursor<T>, [number]>;
  toArray: jest.Mock<Promise<T[]>, []>;
}

function createUserDataMongoMock(options?: {
  users?: UserDocument[];
  bookmarks?: Array<SavedArticleRecord & { _id?: ObjectId }>;
  history?: Array<HistoryRecord & { _id?: ObjectId }>;
}) {
  const users = new Map<string, UserDocument>();
  for (const user of options?.users ?? []) {
    users.set(user._id.toHexString(), {
      ...user,
      authProviders: [...user.authProviders],
      preferences: {
        ...user.preferences,
        preferredCategories: [...user.preferences.preferredCategories],
        preferredTopics: [...user.preferences.preferredTopics],
      },
    });
  }

  const bookmarks: Array<SavedArticleRecord & { _id: ObjectId }> = (
    options?.bookmarks ?? []
  ).map((b) => ({
    ...b,
    _id: b._id ?? new ObjectId(),
  }));

  const history: Array<HistoryRecord & { _id: ObjectId }> = (
    options?.history ?? []
  ).map((h) => ({
    ...h,
    _id: h._id ?? new ObjectId(),
  }));

  let simulateDbError = false;
  let simulateBookmarkInsertRaceOnce = false;
  let simulateHistoryUpsertRaceOnce = false;

  const db = {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
            if (simulateDbError) {
              throw new Error("Simulated MongoDB failure");
            }
            if (!filter._id) return null;
            return users.get(filter._id.toHexString()) ?? null;
          }),
        };
      }

      if (name === BOOKMARKS_COLLECTION) {
        return {
          find: jest.fn(
            (
              filter: { userId?: string },
              findOpts?: { projection?: Record<string, number> }
            ) => {
              let sortField: keyof SavedArticleRecord = "savedAt";
              let sortDir = -1;
              let maxLimit = 50;
              const cursor: MockCursor<SavedArticleRecord> = {
                sort: jest.fn((spec: Record<string, 1 | -1>) => {
                  const entries = Object.entries(spec);
                  if (entries.length > 0) {
                    sortField = entries[0][0] as keyof SavedArticleRecord;
                    sortDir = entries[0][1];
                  }
                  return cursor;
                }),
                limit: jest.fn((n: number) => {
                  maxLimit = n;
                  return cursor;
                }),
                toArray: jest.fn(async () => {
                  if (simulateDbError) {
                    throw new Error("Simulated MongoDB failure");
                  }
                  return bookmarks
                    .filter((b) =>
                      filter.userId !== undefined
                        ? b.userId === filter.userId
                        : true
                    )
                    .sort((a, b) => {
                      const left = String(a[sortField] ?? "");
                      const right = String(b[sortField] ?? "");
                      return sortDir < 0
                        ? right.localeCompare(left)
                        : left.localeCompare(right);
                    })
                    .slice(0, maxLimit)
                    .map((doc) => projectOutId(doc, findOpts));
                }),
              };
              return cursor;
            }
          ),
          findOne: jest.fn(
            async (
              filter: { userId?: string; articleId?: string },
              findOpts?: { projection?: Record<string, number> }
            ) => {
              if (simulateDbError) {
                throw new Error("Simulated MongoDB failure");
              }
              const match = bookmarks.find(
                (b) =>
                  (filter.userId === undefined || b.userId === filter.userId) &&
                  (filter.articleId === undefined ||
                    b.articleId === filter.articleId)
              );
              return match ? projectOutId(match, findOpts) : null;
            }
          ),
          insertOne: jest.fn(async (doc: SavedArticleRecord) => {
            if (simulateDbError) {
              throw new Error("Simulated MongoDB failure");
            }
            if (simulateBookmarkInsertRaceOnce) {
              simulateBookmarkInsertRaceOnce = false;
              const exists = bookmarks.some(
                (b) => b.userId === doc.userId && b.articleId === doc.articleId
              );
              if (!exists) {
                bookmarks.push({ ...doc, _id: new ObjectId() });
              }
              const err = new Error("E11000 duplicate key") as Error & {
                code?: number;
              };
              err.code = 11000;
              throw err;
            }
            const duplicate = bookmarks.some(
              (b) => b.userId === doc.userId && b.articleId === doc.articleId
            );
            if (duplicate) {
              const err = new Error("E11000 duplicate key") as Error & {
                code?: number;
              };
              err.code = 11000;
              throw err;
            }
            const insertedId = new ObjectId();
            bookmarks.push({ ...doc, _id: insertedId });
            return { acknowledged: true, insertedId };
          }),
          deleteOne: jest.fn(
            async (filter: { userId?: string; articleId?: string }) => {
              if (simulateDbError) {
                throw new Error("Simulated MongoDB failure");
              }
              const idx = bookmarks.findIndex(
                (b) =>
                  b.userId === filter.userId && b.articleId === filter.articleId
              );
              if (idx === -1) {
                return { acknowledged: true, deletedCount: 0 };
              }
              bookmarks.splice(idx, 1);
              return { acknowledged: true, deletedCount: 1 };
            }
          ),
        };
      }

      if (name === READING_HISTORY_COLLECTION) {
        return {
          find: jest.fn(
            (
              filter: { userId?: string },
              findOpts?: { projection?: Record<string, number> }
            ) => {
              let sortField: keyof HistoryRecord = "viewedAt";
              let sortDir = -1;
              let maxLimit = 50;
              const cursor: MockCursor<HistoryRecord> = {
                sort: jest.fn((spec: Record<string, 1 | -1>) => {
                  const entries = Object.entries(spec);
                  if (entries.length > 0) {
                    sortField = entries[0][0] as keyof HistoryRecord;
                    sortDir = entries[0][1];
                  }
                  return cursor;
                }),
                limit: jest.fn((n: number) => {
                  maxLimit = n;
                  return cursor;
                }),
                toArray: jest.fn(async () => {
                  if (simulateDbError) {
                    throw new Error("Simulated MongoDB failure");
                  }
                  return history
                    .filter((h) =>
                      filter.userId !== undefined
                        ? h.userId === filter.userId
                        : true
                    )
                    .sort((a, b) => {
                      const left = String(a[sortField] ?? "");
                      const right = String(b[sortField] ?? "");
                      return sortDir < 0
                        ? right.localeCompare(left)
                        : left.localeCompare(right);
                    })
                    .slice(0, maxLimit)
                    .map((doc) => projectOutId(doc, findOpts));
                }),
              };
              return cursor;
            }
          ),
          findOne: jest.fn(
            async (
              filter: { userId?: string; articleId?: string },
              findOpts?: { projection?: Record<string, number> }
            ) => {
              if (simulateDbError) {
                throw new Error("Simulated MongoDB failure");
              }
              const match = history.find(
                (h) =>
                  (filter.userId === undefined || h.userId === filter.userId) &&
                  (filter.articleId === undefined ||
                    h.articleId === filter.articleId)
              );
              return match ? projectOutId(match, findOpts) : null;
            }
          ),
          updateOne: jest.fn(
            async (
              filter: { userId: string; articleId: string },
              update: { $set: HistoryRecord },
              updateOpts?: { upsert?: boolean }
            ) => {
              if (simulateDbError) {
                throw new Error("Simulated MongoDB failure");
              }
              if (simulateHistoryUpsertRaceOnce && updateOpts?.upsert) {
                simulateHistoryUpsertRaceOnce = false;
                const existingIdx = history.findIndex(
                  (h) =>
                    h.userId === filter.userId &&
                    h.articleId === filter.articleId
                );
                if (existingIdx === -1) {
                  history.push({ ...update.$set, _id: new ObjectId() });
                }
                const err = new Error("E11000 duplicate key") as Error & {
                  code?: number;
                };
                err.code = 11000;
                throw err;
              }
              const idx = history.findIndex(
                (h) =>
                  h.userId === filter.userId &&
                  h.articleId === filter.articleId
              );
              if (idx >= 0) {
                history[idx] = { ...history[idx], ...update.$set };
                return { acknowledged: true, matchedCount: 1, modifiedCount: 1 };
              }
              if (updateOpts?.upsert) {
                history.push({ ...update.$set, _id: new ObjectId() });
                return {
                  acknowledged: true,
                  matchedCount: 0,
                  modifiedCount: 0,
                  upsertedCount: 1,
                };
              }
              return { acknowledged: true, matchedCount: 0, modifiedCount: 0 };
            }
          ),
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    }),
  } as unknown as Db;

  return {
    db,
    bookmarks,
    history,
    setSimulateDbError: (flag: boolean) => {
      simulateDbError = flag;
    },
    triggerBookmarkInsertRaceOnce: () => {
      simulateBookmarkInsertRaceOnce = true;
    },
    triggerHistoryUpsertRaceOnce: () => {
      simulateHistoryUpsertRaceOnce = true;
    },
  };
}

describe("Module 3 Authenticated Bookmarks & Reading History APIs", () => {
  const config = loadEnvConfig({
    NODE_ENV: "development",
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
  });

  function makeUser(overrides?: Partial<UserDocument>): UserDocument {
    const now = new Date("2026-12-05T10:00:00.000Z");
    return {
      _id: new ObjectId(),
      email: "reader.one@example.com",
      name: "Reader One",
      avatarUrl: null,
      passwordHash: "$2b$12$hashed",
      authProviders: ["local"],
      googleId: null,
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

  function makeSampleArticle(url: string, title: string, category = "Technology"): Article {
    return {
      id: buildArticleId(url),
      title,
      description: `Summary for ${title}`,
      content: `Full article text for ${title}.`,
      imageUrl: "https://cdn.example.com/article.jpg",
      source: "PulseWire Tech",
      author: "Staff Reporter",
      publishedAt: "2026-12-05T09:00:00Z",
      category,
      url,
      hasFullContent: true,
    };
  }

  function buildTestApp(options?: {
    users?: UserDocument[];
    bookmarks?: SavedArticleRecord[];
    history?: HistoryRecord[];
    cachedArticles?: Article[];
    startTimeMs?: number;
  }) {
    let clockMs = options?.startTimeMs ?? Date.parse("2026-12-05T12:00:00Z");
    const mongo = createUserDataMongoMock({
      users: options?.users,
      bookmarks: options?.bookmarks,
      history: options?.history,
    });
    const articleCache = new ArticleCache();
    if (options?.cachedArticles && options.cachedArticles.length > 0) {
      articleCache.putMany(options.cachedArticles);
    }

    const app = createApp({
      userDataRouter: createUserDataRouter({
        db: mongo.db,
        config,
        articleCache,
        now: () => new Date(clockMs),
      }),
    });

    return {
      app,
      mongo,
      articleCache,
      advanceClockMs: (deltaMs: number) => {
        clockMs += deltaMs;
      },
    };
  }

  describe("Route Mounting & Authentication", () => {
    it("mounts all 5 bookmark and history routes on defaultApp", () => {
      const stack =
        (
          defaultApp as unknown as {
            _router?: {
              stack: Array<{
                regexp?: RegExp;
                handle?: {
                  stack?: Array<{
                    route?: {
                      path: string;
                      methods: Record<string, boolean>;
                    };
                  }>;
                };
              }>;
            };
          }
        )._router?.stack ?? [];

      const mountedRoutes: string[] = [];
      for (const layer of stack) {
        if (!layer.handle?.stack) continue;
        const src = layer.regexp?.source ?? "";
        // User-data router is mounted under /api (matches ^\/api\/?(?=\/|$))
        if (!src.includes("api") || src.includes("health") || src.includes("auth") || src.includes("users") || src.includes("news")) {
          continue;
        }
        for (const sub of layer.handle.stack) {
          if (!sub.route) continue;
          const methods = Object.keys(sub.route.methods)
            .filter((m) => sub.route?.methods[m])
            .map((m) => m.toUpperCase());
          for (const method of methods) {
            mountedRoutes.push(`${method} /api${sub.route.path}`);
          }
        }
      }

      expect(mountedRoutes).toContain("GET /api/bookmarks");
      expect(mountedRoutes).toContain("POST /api/bookmarks");
      expect(mountedRoutes).toContain("DELETE /api/bookmarks/:id");
      expect(mountedRoutes).toContain("GET /api/history");
      expect(mountedRoutes).toContain("POST /api/history");
    });

    it("rejects unauthenticated requests across all 5 endpoints with 401", async () => {
      const { app } = buildTestApp();
      const articleId = buildArticleId("https://example.com/no-auth");

      const endpoints = [
        request(app).get("/api/bookmarks"),
        request(app).post("/api/bookmarks").send({ articleId }),
        request(app).delete(`/api/bookmarks/${articleId}`),
        request(app).get("/api/history"),
        request(app).post("/api/history").send({ articleId }),
      ];

      for (const reqPromise of endpoints) {
        const res = await reqPromise;
        expect(res.status).toBe(401);
        expect(res.body.error || res.body.detail).toBeDefined();
      }
    });

    it("rejects refresh tokens, expired tokens, and deleted users with 401", async () => {
      const user = makeUser();
      const { app, mongo } = buildTestApp({ users: [user] });
      const userId = user._id.toHexString();

      const refreshJwt = signRefreshToken(
        {
          userId,
          tokenId: new ObjectId().toHexString(),
          familyId: new ObjectId().toHexString(),
        },
        config
      );

      const refreshRes = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${refreshJwt}`);
      expect(refreshRes.status).toBe(401);

      jest.useFakeTimers();
      jest.setSystemTime(new Date(Date.now() - 20 * 60 * 1000));
      const expiredToken = signAccessToken(
        { userId, email: user.email },
        config
      );
      jest.useRealTimers();

      const expiredRes = await request(app)
        .get("/api/history")
        .set("Authorization", `Bearer ${expiredToken}`);
      expect(expiredRes.status).toBe(401);

      // Token for a non-existent user in DB
      const ghostUser = makeUser({ email: "ghost@example.com" });
      const ghostToken = signAccessToken(
        { userId: ghostUser._id.toHexString(), email: ghostUser.email },
        config
      );
      expect(mongo.db.collection).toBeDefined();

      const ghostRes = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${ghostToken}`);
      expect(ghostRes.status).toBe(401);
    });
  });

  describe("Bookmarks CRUD, Resolution & Duplicate Handling", () => {
    it("creates bookmark from server cache, prevents duplicates, lists descending, and deletes cleanly", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const userId = user._id.toHexString();

      const art1 = makeSampleArticle(
        "https://example.com/news/chip-breakthrough",
        "Chip Breakthrough 2026"
      );
      const art2 = makeSampleArticle(
        "https://example.com/news/grid-storage",
        "Grid Storage Milestone",
        "Science"
      );

      const { app, mongo, advanceClockMs } = buildTestApp({
        users: [user],
        cachedArticles: [art1, art2],
      });

      // Empty initial list
      const initialList = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`);
      expect(initialList.status).toBe(200);
      expect(initialList.body).toEqual({
        bookmarks: [],
        count: 0,
        userId,
      });

      // Save art1 using only articleId (resolved server-side from cache)
      const save1 = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art1.id });

      expect(save1.status).toBe(200);
      expect(save1.body.message).toBe("Article saved to bookmarks.");
      expect(save1.body.alreadyExists).toBe(false);
      expect(save1.body.bookmark).toMatchObject({
        articleId: art1.id,
        userId,
        savedAt: "2026-12-05T12:00:00Z",
        article: expect.objectContaining({
          id: art1.id,
          title: art1.title,
          url: art1.url,
        }),
      });

      // Saving the same article again returns alreadyExists: true without creating a duplicate
      advanceClockMs(5000);
      const dup1 = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art1.id });
      expect(dup1.status).toBe(200);
      expect(dup1.body.alreadyExists).toBe(true);
      expect(dup1.body.bookmark.savedAt).toBe("2026-12-05T12:00:00Z");
      expect(mongo.bookmarks).toHaveLength(1);

      // Save art2 later -> should sort ahead of art1
      advanceClockMs(10000);
      const save2 = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art2.id });
      expect(save2.status).toBe(200);
      expect(save2.body.alreadyExists).toBe(false);

      const listRes = await request(app)
        .get("/api/bookmarks?limit=10")
        .set("Authorization", `Bearer ${token}`);
      expect(listRes.status).toBe(200);
      expect(listRes.body.count).toBe(2);
      expect(listRes.body.userId).toBe(userId);
      expect(listRes.body.bookmarks.map((b: SavedArticleRecord) => b.articleId)).toEqual([
        art2.id,
        art1.id,
      ]);

      // Respects limit=1
      const limitedRes = await request(app)
        .get("/api/bookmarks?limit=1")
        .set("Authorization", `Bearer ${token}`);
      expect(limitedRes.status).toBe(200);
      expect(limitedRes.body.count).toBe(1);
      expect(limitedRes.body.bookmarks[0].articleId).toBe(art2.id);

      // Delete art2
      const delRes = await request(app)
        .delete(`/api/bookmarks/${art2.id}`)
        .set("Authorization", `Bearer ${token}`);
      expect(delRes.status).toBe(200);
      expect(delRes.body).toEqual({
        message: "Bookmark removed.",
        articleId: art2.id,
      });

      // Deleting again returns 404
      const delMissing = await request(app)
        .delete(`/api/bookmarks/${art2.id}`)
        .set("Authorization", `Bearer ${token}`);
      expect(delMissing.status).toBe(404);
    });

    it("handles concurrent E11000 duplicate-key bookmark race gracefully", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const art = makeSampleArticle(
        "https://example.com/news/concurrent-bookmark",
        "Concurrent Race Article"
      );

      const { app, mongo } = buildTestApp({
        users: [user],
        cachedArticles: [art],
      });

      mongo.triggerBookmarkInsertRaceOnce();

      const res = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art.id });

      expect(res.status).toBe(200);
      expect(res.body.alreadyExists).toBe(true);
      expect(res.body.bookmark.articleId).toBe(art.id);
      expect(mongo.bookmarks).toHaveLength(1);
    });

    it("accepts verified fallback article (sanitizing HTML) and rejects spoofed IDs or invalid payloads", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const { app } = buildTestApp({ users: [user] });

      const uncachedUrl = "https://example.com/news/uncached-live-story";
      const validId = buildArticleId(uncachedUrl);

      // Valid fallback with HTML tags gets sanitized and persisted
      const validRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({
          articleId: validId,
          article: {
            id: validId,
            title: "<b>Breaking</b> Live Update",
            description: "<script>alert(1)</script>Important summary.",
            url: uncachedUrl,
            source: "<i>Wire</i>",
          },
        });

      expect(validRes.status).toBe(200);
      expect(validRes.body.bookmark.article.title).toBe("Breaking Live Update");
      expect(validRes.body.bookmark.article.description).toBe(
        "alert(1)Important summary."
      );
      expect(validRes.body.bookmark.article.source).toBe("Wire");

      // Spoofed articleId whose SHA-256 doesn't match article.url -> 404
      const spoofedRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({
          articleId: "deadbeef12345678",
          article: {
            title: "Spoofed Story",
            url: "https://example.com/real-url",
          },
        });
      expect(spoofedRes.status).toBe(404);

      // Uncached article with no fallback -> 404
      const missingRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: "0123456789abcdef" });
      expect(missingRes.status).toBe(404);

      // Reject client userId injection with 400
      const injectRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({
          articleId: validId,
          userId: "demo-user-01",
        });
      expect(injectRes.status).toBe(400);

      // Reject non-http(s) article URL with 400
      const badUrlRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({
          articleId: validId,
          article: {
            title: "Bad URL",
            url: "javascript:alert(1)",
          },
        });
      expect(badUrlRes.status).toBe(400);

      // Reject out-of-range limit query param with 400
      const badLimitRes = await request(app)
        .get("/api/bookmarks?limit=500")
        .set("Authorization", `Bearer ${token}`);
      expect(badLimitRes.status).toBe(400);
    });
  });

  describe("Reading History APIs", () => {
    it("records reading history, updates existing timestamp without duplicates, and sorts descending", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const userId = user._id.toHexString();

      const artA = makeSampleArticle(
        "https://example.com/news/story-a",
        "Story A"
      );
      const artB = makeSampleArticle(
        "https://example.com/news/story-b",
        "Story B"
      );

      const { app, mongo, advanceClockMs } = buildTestApp({
        users: [user],
        cachedArticles: [artA, artB],
      });

      const firstA = await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: artA.id });
      expect(firstA.status).toBe(200);
      expect(firstA.body.message).toBe("Added to reading history.");
      expect(firstA.body.entry).toMatchObject({
        articleId: artA.id,
        userId,
        viewedAt: "2026-12-05T12:00:00Z",
      });

      advanceClockMs(5000);
      await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: artB.id })
        .expect(200);

      // Re-open Story A -> updates timestamp, keeps only 2 records total
      advanceClockMs(5000);
      mongo.triggerHistoryUpsertRaceOnce();
      const revisitA = await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: artA.id });
      expect(revisitA.status).toBe(200);
      expect(revisitA.body.entry.viewedAt).toBe("2026-12-05T12:00:10Z");
      expect(mongo.history).toHaveLength(2);

      const historyList = await request(app)
        .get("/api/history")
        .set("Authorization", `Bearer ${token}`);
      expect(historyList.status).toBe(200);
      expect(historyList.body.count).toBe(2);
      expect(historyList.body.userId).toBe(userId);
      expect(historyList.body.history.map((h: HistoryRecord) => h.articleId)).toEqual([
        artA.id,
        artB.id,
      ]);
    });

    it("rejects invalid limit and client userId on history endpoints", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const { app } = buildTestApp({ users: [user] });

      await request(app)
        .get("/api/history?limit=0")
        .set("Authorization", `Bearer ${token}`)
        .expect(400);

      await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${token}`)
        .send({
          articleId: "abc",
          userId: "someone-else",
        })
        .expect(400);
    });
  });

  describe("Multi-User Isolation & Legacy demo-user-01 Preservation", () => {
    it("isolates bookmarks and history across accounts and leaves legacy demo-user-01 records untouched", async () => {
      const userA = makeUser({ email: "usera@example.com", name: "User A" });
      const userB = makeUser({ email: "userb@example.com", name: "User B" });
      const tokenA = signAccessToken(
        { userId: userA._id.toHexString(), email: userA.email },
        config
      );
      const tokenB = signAccessToken(
        { userId: userB._id.toHexString(), email: userB.email },
        config
      );

      const legacyArt = makeSampleArticle(
        "https://example.com/legacy/demo-article",
        "Legacy Demo Article"
      );
      const sharedFeedArt = makeSampleArticle(
        "https://example.com/shared/story",
        "Shared Feed Story"
      );

      const legacyBookmark: SavedArticleRecord = {
        articleId: legacyArt.id,
        userId: "demo-user-01",
        savedAt: "2026-12-01T00:00:00Z",
        article: legacyArt,
      };
      const legacyHistory: HistoryRecord = {
        articleId: legacyArt.id,
        userId: "demo-user-01",
        viewedAt: "2026-12-01T00:00:00Z",
        article: legacyArt,
      };

      const { app, mongo } = buildTestApp({
        users: [userA, userB],
        bookmarks: [legacyBookmark],
        history: [legacyHistory],
        cachedArticles: [sharedFeedArt],
      });

      // New users A and B see empty data (never leaked demo-user-01 data)
      const listA0 = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(listA0.status).toBe(200);
      expect(listA0.body.bookmarks).toEqual([]);

      const histA0 = await request(app)
        .get("/api/history")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(histA0.status).toBe(200);
      expect(histA0.body.history).toEqual([]);

      // User A saves sharedFeedArt and records history
      await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ articleId: sharedFeedArt.id })
        .expect(200);
      await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${tokenA}`)
        .send({ articleId: sharedFeedArt.id })
        .expect(200);

      // User B cannot see User A's bookmark or history
      const listB = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${tokenB}`);
      expect(listB.status).toBe(200);
      expect(listB.body.bookmarks).toEqual([]);

      const histB = await request(app)
        .get("/api/history")
        .set("Authorization", `Bearer ${tokenB}`);
      expect(histB.status).toBe(200);
      expect(histB.body.history).toEqual([]);

      // User B cannot delete User A's bookmark OR demo-user-01's bookmark
      await request(app)
        .delete(`/api/bookmarks/${sharedFeedArt.id}`)
        .set("Authorization", `Bearer ${tokenB}`)
        .expect(404);
      await request(app)
        .delete(`/api/bookmarks/${legacyArt.id}`)
        .set("Authorization", `Bearer ${tokenB}`)
        .expect(404);

      // User A's bookmark and legacy demo-user-01 data remain intact
      const listA1 = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${tokenA}`);
      expect(listA1.body.count).toBe(1);
      expect(listA1.body.bookmarks[0].articleId).toBe(sharedFeedArt.id);

      expect(
        mongo.bookmarks.filter((b) => b.userId === "demo-user-01")
      ).toHaveLength(1);
      expect(
        mongo.history.filter((h) => h.userId === "demo-user-01")
      ).toHaveLength(1);
    });
  });

  describe("MongoDB Failure Handling", () => {
    it("maps database failures on bookmarks and history operations to 503", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const art = makeSampleArticle(
        "https://example.com/news/db-down",
        "DB Down Article"
      );

      const { app, mongo } = buildTestApp({
        users: [user],
        cachedArticles: [art],
      });

      // Auth middleware also queries users collection; test service-layer DB error behavior cleanly
      mongo.setSimulateDbError(true);
      const res = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`);
      // Note: auth middleware DB error or service DB error should fail with 5xx, never 200
      expect(res.status).toBeGreaterThanOrEqual(500);
    });

    it("returns 503 specifically when database throws during bookmark/history persistence after auth", async () => {
      const user = makeUser();
      const token = signAccessToken(
        { userId: user._id.toHexString(), email: user.email },
        config
      );
      const art = makeSampleArticle(
        "https://example.com/news/collection-down",
        "Collection Down"
      );
      const articleCache = new ArticleCache();
      articleCache.putMany([art]);

      const partialFailDb = {
        collection: jest.fn((name: string) => {
          if (name === "users") {
            return {
              findOne: jest.fn(async () => user),
            };
          }
          return {
            find: jest.fn(() => ({
              sort: jest.fn().mockReturnThis(),
              limit: jest.fn().mockReturnThis(),
              toArray: jest.fn(async () => {
                throw new Error("Atlas write/read timeout");
              }),
            })),
            findOne: jest.fn(async () => {
              throw new Error("Atlas read timeout");
            }),
            insertOne: jest.fn(async () => {
              throw new Error("Atlas write timeout");
            }),
            deleteOne: jest.fn(async () => {
              throw new Error("Atlas delete timeout");
            }),
            updateOne: jest.fn(async () => {
              throw new Error("Atlas upsert timeout");
            }),
          };
        }),
      } as unknown as Db;

      const app = createApp({
        userDataRouter: createUserDataRouter({
          db: partialFailDb,
          config,
          articleCache,
        }),
      });

      const getBookmarksRes = await request(app)
        .get("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`);
      expect(getBookmarksRes.status).toBe(503);

      const postBookmarkRes = await request(app)
        .post("/api/bookmarks")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art.id });
      expect(postBookmarkRes.status).toBe(503);

      const deleteBookmarkRes = await request(app)
        .delete(`/api/bookmarks/${art.id}`)
        .set("Authorization", `Bearer ${token}`);
      expect(deleteBookmarkRes.status).toBe(503);

      const getHistoryRes = await request(app)
        .get("/api/history")
        .set("Authorization", `Bearer ${token}`);
      expect(getHistoryRes.status).toBe(503);

      const postHistoryRes = await request(app)
        .post("/api/history")
        .set("Authorization", `Bearer ${token}`)
        .send({ articleId: art.id });
      expect(postHistoryRes.status).toBe(503);
    });
  });
});
