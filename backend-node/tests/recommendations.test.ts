import { Db, ObjectId } from "mongodb";
import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { Article, NewsCategory } from "../src/models/news.model";
import {
  DEFAULT_USER_PREFERENCES,
  PublicUser,
  UserDocument,
} from "../src/models/user.model";
import {
  BOOKMARKS_COLLECTION,
  HistoryRecord,
  READING_HISTORY_COLLECTION,
  SavedArticleRecord,
} from "../src/models/userData.model";
import { createNewsRouter } from "../src/routes/news.routes";
import { ArticleCache } from "../src/services/articleCache.service";
import { createGNewsProvider } from "../src/services/gnews.provider";
import {
  getPersonalizedRecommendationsForUser,
  RECOMMENDATION_WEIGHTS,
} from "../src/services/recommendations.service";
import { buildArticleId } from "../src/utils/articleNormalization";
import { signAccessToken } from "../src/utils/jwt";

const NOW_ISO = "2026-12-22T12:00:00Z";
const NOW_MS = Date.parse(NOW_ISO);

function hoursAgoIso(hours: number): string {
  return new Date(NOW_MS - hours * 60 * 60 * 1000)
    .toISOString()
    .replace(/\.\d{3}Z$/, "Z");
}

function makeArticle(
  seed: string,
  title: string,
  category: NewsCategory,
  options?: Partial<Article>
): Article {
  const url = options?.url ?? `https://news.example.com/${seed}`;
  return {
    id: options?.id ?? buildArticleId(url),
    title,
    description: options?.description ?? `${title} detailed summary.`,
    content: options?.content ?? `${title} complete article text.`,
    imageUrl: options?.imageUrl ?? `https://news.example.com/img/${seed}.jpg`,
    source: options?.source ?? "TechLedger",
    author: options?.author ?? "Staff",
    publishedAt: options?.publishedAt ?? hoursAgoIso(2),
    category,
    url,
    hasFullContent: false,
  };
}

function makeUserDoc(
  id: ObjectId,
  email: string,
  name: string,
  preferences?: Partial<UserDocument["preferences"]>
): UserDocument {
  const now = new Date("2026-12-20T10:00:00Z");
  return {
    _id: id,
    email,
    name,
    avatarUrl: null,
    passwordHash: "hashed-pw",
    authProviders: ["local"],
    googleId: null,
    isEmailVerified: true,
    preferences: {
      ...DEFAULT_USER_PREFERENCES,
      ...preferences,
      preferredCategories:
        preferences?.preferredCategories ?? DEFAULT_USER_PREFERENCES.preferredCategories,
      preferredTopics:
        preferences?.preferredTopics ?? DEFAULT_USER_PREFERENCES.preferredTopics,
    },
    lastLoginAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

interface MockCursor<T> {
  sort: jest.Mock<MockCursor<T>, []>;
  limit: jest.Mock<MockCursor<T>, [number]>;
  toArray: jest.Mock<Promise<T[]>, []>;
}

function createRecommendationsMongoMock(options: {
  users: UserDocument[];
  bookmarks?: SavedArticleRecord[];
  history?: HistoryRecord[];
}) {
  const usersMap = new Map<string, UserDocument>();
  for (const u of options.users) {
    usersMap.set(u._id.toHexString(), u);
  }
  const bookmarks = [...(options.bookmarks ?? [])];
  const history = [...(options.history ?? [])];

  const makeCursor = <T extends object>(rows: T[], sortKey: keyof T): MockCursor<T> => ({
    sort: jest.fn(() =>
      makeCursor(
        [...rows].sort((a, b) =>
          String(b[sortKey] ?? "").localeCompare(String(a[sortKey] ?? ""))
        ),
        sortKey
      )
    ),
    limit: jest.fn((max: number) => makeCursor(rows.slice(0, max), sortKey)),
    toArray: jest.fn(async () => rows.map((r) => ({ ...r }))),
  });

  const db = {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId }) => {
            if (!filter._id) return null;
            return usersMap.get(filter._id.toHexString()) ?? null;
          }),
        };
      }
      if (name === BOOKMARKS_COLLECTION) {
        return {
          find: jest.fn((filter: { userId?: string }) =>
            makeCursor(
              bookmarks.filter((b) => b.userId === filter.userId),
              "savedAt"
            )
          ),
        };
      }
      if (name === READING_HISTORY_COLLECTION) {
        return {
          find: jest.fn((filter: { userId?: string }) =>
            makeCursor(
              history.filter((h) => h.userId === filter.userId),
              "viewedAt"
            )
          ),
        };
      }
      return {
        indexes: jest.fn(async () => []),
        createIndex: jest.fn(async () => "idx"),
      };
    }),
  } as unknown as Db;

  return { db };
}

describe("Phase 5 Personalized Recommendations Backend", () => {
  const authConfig = loadEnvConfig({
    NODE_ENV: "development",
    JWT_ACCESS_SECRET: "phase5-access-secret-key-minimum-32chars!!",
    JWT_REFRESH_SECRET: "phase5-refresh-secret-key-minimum-32chars!",
    JWT_ISSUER: "pulsewire-test",
    JWT_AUDIENCE: "pulsewire-users",
    GNEWS_API_KEY: "mock-gnews-secret-0123456789abcdef",
  });

  it("mounts GET /api/news/recommendations once on defaultApp before /:id", () => {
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

    const newsPaths: string[] = [];
    for (const layer of stack) {
      if (layer.handle?.stack && layer.regexp?.source.includes("news")) {
        for (const sub of layer.handle.stack) {
          if (sub.route && sub.route.methods.get) {
            newsPaths.push(sub.route.path);
          }
        }
      }
    }

    const recIdx = newsPaths.indexOf("/recommendations");
    const detailIdx = newsPaths.indexOf("/:id");
    expect(recIdx).toBeGreaterThanOrEqual(0);
    expect(detailIdx).toBeGreaterThan(recIdx);
  });

  it("rejects unauthenticated or invalid bearer requests with 401 and honors query limit validation", async () => {
    const userId = new ObjectId();
    const user = makeUserDoc(userId, "alice@example.com", "Alice");
    const { db } = createRecommendationsMongoMock({ users: [user] });
    const app = createApp({
      config: authConfig,
      newsRouter: createNewsRouter({
        config: authConfig,
        db,
        articleCache: new ArticleCache(),
        now: () => NOW_MS,
      }),
    });

    const missingAuth = await request(app).get("/api/news/recommendations");
    expect(missingAuth.status).toBe(401);

    const badToken = await request(app)
      .get("/api/news/recommendations")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(badToken.status).toBe(401);

    const validToken = signAccessToken(
      { userId: userId.toHexString(), email: user.email },
      authConfig
    );

    const invalidLimitZero = await request(app)
      .get("/api/news/recommendations?limit=0")
      .set("Authorization", `Bearer ${validToken}`);
    expect(invalidLimitZero.status).toBe(400);

    const invalidLimitOver = await request(app)
      .get("/api/news/recommendations?limit=21")
      .set("Authorization", `Bearer ${validToken}`);
    expect(invalidLimitOver.status).toBe(400);

    const invalidLimitAlpha = await request(app)
      .get("/api/news/recommendations?limit=abc")
      .set("Authorization", `Bearer ${validToken}`);
    expect(invalidLimitAlpha.status).toBe(400);
  });

  it("enforces strict user isolation, excludes bookmarked/read/duplicate articles, and protects privacy", async () => {
    const userAId = new ObjectId();
    const userBId = new ObjectId();

    const userA = makeUserDoc(userAId, "alice@example.com", "Alice", {
      preferredCategories: ["Tech"],
      defaultCategory: "Tech",
      preferredTopics: ["semiconductors"],
    });
    const userB = makeUserDoc(userBId, "bob@example.com", "Bob", {
      preferredCategories: ["Sports"],
      defaultCategory: "Sports",
      preferredTopics: ["football"],
    });

    const bookmarkedByA = makeArticle(
      "saved-a1",
      "Semiconductor lithography advances boost yields",
      "Tech",
      { url: "https://news.example.com/saved-a1" }
    );
    const readByA = makeArticle(
      "read-a1",
      "Central bank reviews inflation forecasts",
      "Finance",
      { url: "https://news.example.com/read-a1" }
    );
    const bookmarkedByB = makeArticle(
      "saved-b1",
      "World Cup stadium preparations accelerate",
      "Sports",
      { url: "https://news.example.com/saved-b1" }
    );

    const candidateTopMatch = makeArticle(
      "cand-top",
      "Next-gen semiconductor lithography fabs open in Arizona",
      "Tech",
      { publishedAt: hoursAgoIso(1) }
    );
    const candidateDupCopy = makeArticle(
      "cand-dup",
      "Semiconductor lithography advances boost yields",
      "Tech",
      { url: "https://mirror.example.com/copy-of-saved-a1?utm_source=gnews" }
    );
    const candidateSameUrlTracking = makeArticle(
      "cand-url-dup",
      "Lithography breakthroughs reported by industry",
      "Tech",
      { url: "https://news.example.com/saved-a1?utm_medium=rss" }
    );
    const candidateSports = makeArticle(
      "cand-sports",
      "World Cup stadium opening ceremony details",
      "Sports",
      { publishedAt: hoursAgoIso(1) }
    );

    const cache = new ArticleCache();
    cache.putMany([
      bookmarkedByA,
      readByA,
      bookmarkedByB,
      candidateTopMatch,
      candidateDupCopy,
      candidateSameUrlTracking,
      candidateSports,
    ]);

    const { db } = createRecommendationsMongoMock({
      users: [userA, userB],
      bookmarks: [
        {
          userId: userAId.toHexString(),
          articleId: bookmarkedByA.id,
          article: bookmarkedByA,
          savedAt: hoursAgoIso(3),
        },
        {
          userId: userBId.toHexString(),
          articleId: bookmarkedByB.id,
          article: bookmarkedByB,
          savedAt: hoursAgoIso(2),
        },
      ],
      history: [
        {
          userId: userAId.toHexString(),
          articleId: readByA.id,
          article: readByA,
          viewedAt: hoursAgoIso(2),
        },
      ],
    });

    const app = createApp({
      config: authConfig,
      newsRouter: createNewsRouter({
        config: authConfig,
        db,
        articleCache: cache,
        now: () => NOW_MS,
      }),
    });

    const tokenA = signAccessToken(
      { userId: userAId.toHexString(), email: userA.email },
      authConfig
    );

    // Even if caller tampers with ?userId=bob, recommendations remain strictly scoped to Alice
    const res = await request(app)
      .get(`/api/news/recommendations?limit=5&userId=${userBId.toHexString()}`)
      .set("Authorization", `Bearer ${tokenA}`);

    expect(res.status).toBe(200);
    expect(res.body.mode).toBe("personalized");
    expect(res.body.limit).toBe(5);
    expect(res.body.weights).toEqual(RECOMMENDATION_WEIGHTS);

    const recIds = (res.body.recommendations as Array<{ article: Article }>).map(
      (r) => r.article.id
    );
    // Excluded Alice's saved article, read article, exact URL copy, and exact title copy
    expect(recIds).not.toContain(bookmarkedByA.id);
    expect(recIds).not.toContain(readByA.id);
    expect(recIds).not.toContain(candidateDupCopy.id);
    expect(recIds).not.toContain(candidateSameUrlTracking.id);
    // Bob's bookmark does NOT get excluded for Alice, and top match for Alice ranks #1
    expect(res.body.recommendations[0].article.id).toBe(candidateTopMatch.id);
    expect(res.body.recommendations[0].explanation).toMatch(/saved articles|followed topic|Tech/i);

    // Privacy check: zero PII / credentials / other userIds in response
    const serialized = JSON.stringify(res.body);
    expect(serialized).not.toContain(userA.email);
    expect(serialized).not.toContain(userB.email);
    expect(serialized).not.toContain(userAId.toHexString());
    expect(serialized).not.toContain(userBId.toHexString());
    expect(serialized).not.toContain("hashed-pw");
  });

  it("scores explicit preferences, bookmark affinity, reading history affinity, and recency with truthful explanations", async () => {
    const userId = new ObjectId().toHexString();
    const user: PublicUser = {
      id: userId,
      email: "user@example.com",
      name: "Analyst",
      avatarUrl: null,
      authProviders: ["local"],
      isEmailVerified: true,
      preferences: {
        preferredCategories: ["Finance"],
        defaultCategory: "Finance",
        preferredTopics: [],
        theme: "system",
        summaryLength: "medium",
      },
      createdAt: new Date("2026-12-01T00:00:00Z"),
      updatedAt: new Date("2026-12-01T00:00:00Z"),
    };

    const cache = new ArticleCache();
    const financeRecent = makeArticle(
      "fin-recent",
      "Treasury yields shift before Fed meeting",
      "Finance",
      { publishedAt: hoursAgoIso(1) }
    );
    const financeStale = makeArticle(
      "fin-stale",
      "Regional banks post steady quarterly margins",
      "Finance",
      { publishedAt: hoursAgoIso(60) }
    );
    const techBookmarkMatch = makeArticle(
      "tech-bm",
      "Battery recycling plants expand cobalt recovery",
      "Tech",
      { publishedAt: hoursAgoIso(2) }
    );
    const sportsHistoryMatch = makeArticle(
      "sports-hist",
      "Formula racing qualifying wraps up in Monza",
      "Sports",
      { publishedAt: hoursAgoIso(2) }
    );
    const unrelatedGlobal = makeArticle(
      "glob-unrel",
      "Maritime shipping routes experience seasonal fog",
      "Global",
      { publishedAt: hoursAgoIso(3) }
    );

    // Duplicate of financeRecent with different ID/URL should be deduped by normalized title
    const duplicateFinance = makeArticle(
      "fin-dup",
      "Treasury yields shift before Fed meeting",
      "Finance",
      { url: "https://other.example.com/treasury-yields", publishedAt: hoursAgoIso(1) }
    );

    cache.putMany([
      financeRecent,
      financeStale,
      techBookmarkMatch,
      sportsHistoryMatch,
      unrelatedGlobal,
      duplicateFinance,
    ]);

    const result = await getPersonalizedRecommendationsForUser(user, 10, {
      articleCache: cache,
      now: () => NOW_MS,
      listBookmarksFn: async () => [
        {
          userId,
          articleId: "saved-battery",
          article: makeArticle(
            "saved-battery",
            "Grid battery recycling reaches commercial scale",
            "Tech"
          ),
          savedAt: hoursAgoIso(5),
        },
      ],
      listHistoryFn: async () => [
        {
          userId,
          articleId: "hist-sports",
          article: makeArticle(
            "hist-sports",
            "Grand prix sprint race standings updated",
            "Sports"
          ),
          viewedAt: hoursAgoIso(3),
        },
      ],
    });

    // Duplicate headline across different URLs collapses to strictly 1 recommendation
    const treasuryMatches = result.recommendations.filter(
      (r) => r.article.title === financeRecent.title
    );
    expect(treasuryMatches).toHaveLength(1);
    expect(result.recommendations).toHaveLength(5);

    const byId = new Map(result.recommendations.map((r) => [r.article.id, r]));
    // Recent Finance outscores stale Finance via recency signal
    expect(treasuryMatches[0].score).toBeGreaterThan(
      byId.get(financeStale.id)!.score
    );
    expect(treasuryMatches[0].explanation).toBe(
      "Because you follow Finance."
    );

    // Bookmark topic/category match gets truthful saved-articles explanation
    expect(byId.get(techBookmarkMatch.id)!.explanation).toMatch(
      /similar to topics in your saved articles|saved articles in tech/i
    );

    // History affinity match gets truthful reading history explanation
    expect(byId.get(sportsHistoryMatch.id)!.explanation).toBe(
      "Based on your recent reading in Sports."
    );

    // Unrelated Global article gets truthful fallback explanation without claiming user interest
    expect(byId.get(unrelatedGlobal.id)!.explanation).toBe(
      "Recent coverage from PulseWire feeds."
    );
    expect(byId.get(unrelatedGlobal.id)!.matchedSignals).toEqual([
      "recency",
      "general_fallback",
    ]);
  });

  it("handles cold-start users, missing/incomplete preferences, empty candidates, and provider errors safely", async () => {
    const cache = new ArticleCache();
    const g1 = makeArticle("g1", "Breaking ocean wind turbine deployment", "Tech", {
      publishedAt: hoursAgoIso(1),
    });
    const g2 = makeArticle("g2", "Quarterly housing permits ease nationwide", "Finance", {
      publishedAt: hoursAgoIso(10),
    });
    cache.putMany([g1, g2]);

    // 1. User with explicit preferences only (zero bookmarks, zero history) -> preferences_fallback
    const prefOnlyUser: PublicUser = {
      id: new ObjectId().toHexString(),
      email: "pref@example.com",
      name: "Pref Only",
      avatarUrl: null,
      authProviders: ["local"],
      isEmailVerified: true,
      preferences: {
        preferredCategories: ["Finance"],
        defaultCategory: "Finance",
        preferredTopics: [],
        theme: "system",
        summaryLength: "medium",
      },
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const prefRes = await getPersonalizedRecommendationsForUser(prefOnlyUser, 10, {
      articleCache: cache,
      now: () => NOW_MS,
      listBookmarksFn: async () => [],
      listHistoryFn: async () => [],
    });
    expect(prefRes.mode).toBe("preferences_fallback");
    expect(prefRes.recommendations[0].article.category).toBe("Finance");
    expect(prefRes.recommendations[0].explanation).toBe("Because you follow Finance.");

    // 2. Incomplete/empty preferences + zero activity -> general_fallback ranked by recency
    const emptyPrefUser = {
      ...prefOnlyUser,
      preferences: {
        preferredCategories: [],
        preferredTopics: [],
      } as unknown as PublicUser["preferences"],
    };

    const fallbackRes = await getPersonalizedRecommendationsForUser(
      emptyPrefUser,
      1,
      {
        articleCache: cache,
        now: () => NOW_MS,
        listBookmarksFn: async () => [],
        listHistoryFn: async () => [],
      }
    );
    expect(fallbackRes.mode).toBe("general_fallback");
    expect(fallbackRes.recommendations).toHaveLength(1);
    expect(fallbackRes.recommendations[0].article.id).toBe(g1.id);
    expect(fallbackRes.recommendations[0].explanation).toBe(
      "Recent coverage across PulseWire feeds."
    );

    // 3. Empty cache + failing upstream provider -> safe empty state without throwing or leaking keys
    const failingProvider = createGNewsProvider({
      fetchFn: jest.fn(async () => ({ status: 503, json: async () => ({}) })) as unknown as typeof fetch,
      now: () => NOW_MS,
      sleep: jest.fn(async () => undefined),
      requestSpacingMs: 0,
      articleCache: new ArticleCache(),
    });

    const emptyCacheRes = await getPersonalizedRecommendationsForUser(
      prefOnlyUser,
      10,
      {
        config: authConfig,
        articleCache: new ArticleCache(),
        newsService: {
          getCategoryNewsFeed: async (input) => {
            await failingProvider.fetchTopHeadlines({
              ...input,
              apiKey: authConfig.gnewsApiKey!,
            });
            return {
              articles: [],
              page: 1,
              limit: 10,
              totalResults: 0,
              hasMore: false,
              category: input.category,
              provider: "gnews",
            };
          },
        },
        now: () => NOW_MS,
        listBookmarksFn: async () => {
          throw new Error("Transient bookmarks error");
        },
        listHistoryFn: async () => [],
      }
    );
    expect(emptyCacheRes.recommendations).toEqual([]);
    expect(emptyCacheRes.totalResults).toBe(0);
    expect(JSON.stringify(emptyCacheRes)).not.toContain("mock-gnews-secret");
  });
});
