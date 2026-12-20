import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { createNewsRouter } from "../src/routes/news.routes";
import { ArticleCache } from "../src/services/articleCache.service";
import { createGNewsProvider } from "../src/services/gnews.provider";
import { createNewsApiProvider } from "../src/services/newsapi.provider";
import { buildArticleId } from "../src/utils/articleNormalization";

const SAMPLE_TECH_PAYLOAD = {
  totalArticles: 25,
  articles: [
    {
      title: "AI Chips Reach 40% Efficiency Gain in New Server Benchmarks",
      description:
        "Engineers unveiled next-generation accelerators designed to cut power draw.",
      content:
        "Engineers unveiled next-generation accelerators designed to reduce data center energy consumption by 40%. Cloud providers plan pilot deployments next year. [+1420 chars]",
      url: "https://example.com/ai-chips-efficiency",
      image: "https://example.com/images/chips.jpg",
      publishedAt: "2026-12-01T10:30:00Z",
      source: { name: "TechLedger", url: "https://example.com" },
    },
    {
      title: "AI Chips Reach 40% Efficiency Gain in New Server Benchmarks",
      description: "Duplicate headline should be removed.",
      content: "Duplicate body.",
      url: "https://example.com/ai-chips-efficiency-duplicate",
      image: "not-a-valid-image-url",
      publishedAt: "invalid-timestamp",
      source: { name: "MirrorDaily" },
    },
    {
      title: "Open-Source Maintainers Adopt Automated Auditing",
      description: "Dependency checks rolled out.",
      content: "",
      url: "https://example.com/oss-auditing",
      image: null,
      publishedAt: "2026-12-01T09:00:00Z",
      source: { name: "DevChronicle" },
    },
  ],
};

describe("Stage 7 News Aggregation API Routes (Supertest)", () => {
  const validConfig = loadEnvConfig({
    NODE_ENV: "development",
    GNEWS_API_KEY: "mock-gnews-api-key-0123456789abcdef",
  });

  function buildNewsTestApp(options?: {
    fetchFn?: typeof fetch;
    config?: ReturnType<typeof loadEnvConfig>;
  }) {
    let clockMs = 1_765_000_000_000;
    const articleCache = new ArticleCache();
    const fetchFn =
      options?.fetchFn ??
      (jest.fn(async () => ({
        status: 200,
        json: async () => SAMPLE_TECH_PAYLOAD,
      })) as unknown as typeof fetch);

    const gnewsProvider = createGNewsProvider({
      fetchFn,
      now: () => clockMs,
      sleep: jest.fn(async (ms: number) => {
        clockMs += ms;
      }),
      articleCache,
    });

    const app = createApp({
      newsRouter: createNewsRouter({
        config: options?.config ?? validConfig,
        gnewsProvider,
        articleCache,
      }),
    });

    return {
      app,
      fetchFn,
      advanceClock: (ms: number) => {
        clockMs += ms;
      },
    };
  }

  it("mounts GET /api/news and GET /api/news/:id once on defaultApp", () => {
    const stack = (defaultApp as unknown as {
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
    })._router?.stack ?? [];

    const mounted: string[] = [];
    for (const layer of stack) {
      if (layer.handle?.stack && layer.regexp?.source.includes("news")) {
        for (const sub of layer.handle.stack) {
          if (sub.route) {
            for (const m of Object.keys(sub.route.methods)) {
              mounted.push(`${m.toUpperCase()} /api/news${sub.route.path}`);
            }
          }
        }
      }
    }

    expect(mounted.filter((r) => r === "GET /api/news/")).toHaveLength(1);
    expect(mounted.filter((r) => r === "GET /api/news/:id")).toHaveLength(1);
  });

  it("serves GET /api/news?category=Tech&page=1&limit=9 with normalized, deduplicated articles and hasMore", async () => {
    const { app, fetchFn } = buildNewsTestApp();

    const res = await request(app).get("/api/news?category=Tech&page=1&limit=9");

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      page: 1,
      limit: 9,
      totalResults: 25,
      hasMore: true,
      category: "Tech",
      provider: "gnews",
    });
    expect(res.body.articles).toHaveLength(2);
    expect(res.body.articles[0].id).toBe(
      buildArticleId("https://example.com/ai-chips-efficiency")
    );
    expect(res.body.articles[0].content).not.toContain("[+1420 chars]");
    expect(res.body.articles[0].hasFullContent).toBe(false);
    expect(res.body.articles[1].imageUrl).toBeNull();
    expect(fetchFn).toHaveBeenCalledTimes(1);

    const calledUrl = new URL(
      (fetchFn as jest.Mock).mock.calls[0][0] as string
    );
    expect(calledUrl.searchParams.get("category")).toBe("technology");
    expect(calledUrl.searchParams.get("max")).toBe("9");
    expect(calledUrl.searchParams.get("page")).toBe("1");
    expect(calledUrl.searchParams.get("lang")).toBe("en");
  });

  it("supports Finance, Global, and Sports categories and computes hasMore=false when end is reached", async () => {
    const fetchFn = jest.fn(async () => ({
      status: 200,
      json: async () => ({
        totalArticles: 2,
        articles: [SAMPLE_TECH_PAYLOAD.articles[0]],
      }),
    })) as unknown as typeof fetch;

    const { app } = buildNewsTestApp({ fetchFn });

    const cases: Array<[string, string, string]> = [
      ["Finance", "Finance", "business"],
      ["Global", "Global", "world"],
      ["Sports", "Sports", "sports"],
    ];

    for (const [idx, [inputCat, expectedCat, expectedTopic]] of cases.entries()) {
      const res = await request(app).get(
        `/api/news?category=${inputCat}&page=1&limit=10`
      );
      expect(res.status).toBe(200);
      expect(res.body.category).toBe(expectedCat);
      expect(res.body.hasMore).toBe(false);
      const calledUrl = new URL(
        (fetchFn as jest.Mock).mock.calls[idx][0] as string
      );
      expect(calledUrl.searchParams.get("category")).toBe(expectedTopic);
    }
  });

  it("rejects invalid category, page, and limit query parameters with 400", async () => {
    const { app, fetchFn } = buildNewsTestApp();

    const invalidQueries = [
      "/api/news?category=UnknownTopic",
      "/api/news?page=0",
      "/api/news?page=51",
      "/api/news?page=abc",
      "/api/news?page=1.5",
      "/api/news?limit=0",
      "/api/news?limit=21",
      "/api/news?limit=nope",
    ];

    for (const url of invalidQueries) {
      const res = await request(app).get(url);
      expect(res.status).toBe(400);
    }
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("returns 503 when GNEWS_API_KEY is missing and 502 on GNews upstream errors", async () => {
    const unconfigured = buildNewsTestApp({
      config: loadEnvConfig({ NODE_ENV: "development" }),
    });
    const missingKeyRes = await request(unconfigured.app).get(
      "/api/news?category=Tech"
    );
    expect(missingKeyRes.status).toBe(503);

    const rateLimited = buildNewsTestApp({
      fetchFn: jest.fn(async () => ({
        status: 429,
        json: async () => ({}),
      })) as unknown as typeof fetch,
    });
    const rlRes = await request(rateLimited.app).get("/api/news?category=Tech");
    expect(rlRes.status).toBe(502);
  });

  it("serves GET /api/news/:id from article cache and returns 404 for unknown IDs", async () => {
    const { app } = buildNewsTestApp();

    const feedRes = await request(app).get("/api/news?category=Tech");
    const firstArticle = feedRes.body.articles[0];

    const detailRes = await request(app).get(`/api/news/${firstArticle.id}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body).toEqual(firstArticle);

    const missingRes = await request(app).get("/api/news/nonexistent-id-123");
    expect(missingRes.status).toBe(404);
  });

  it("supports combined GNews + NewsAPI route aggregation and detail resolution over HTTP", async () => {
    let clockMs = 1_765_000_000_000;
    const articleCache = new ArticleCache();
    const combinedConfig = loadEnvConfig({
      NODE_ENV: "development",
      GNEWS_API_KEY: "mock-gnews-key-0123456789abcdef",
      NEWS_API_KEY: "mock-newsapi-key-0123456789abcd",
      NEWSAPI_COUNTRY: "us",
    });

    const gnewsFetch = jest.fn(async () => ({
      status: 200,
      json: async () => SAMPLE_TECH_PAYLOAD,
    })) as unknown as typeof fetch;
    const newsApiFetch = jest.fn(async () => ({
      status: 200,
      json: async () => ({
        status: "ok",
        totalResults: 2,
        articles: [
          {
            title: "Breaking NewsAPI Semiconductor Update",
            description: "Fresh fab expansion.",
            content: "Full fab announcement.",
            url: "https://example.com/newsapi-semiconductor",
            urlToImage: "https://example.com/fab.png",
            publishedAt: "2026-12-02T12:00:00Z",
            source: { name: "SiliconWire" },
            author: "Reporter",
          },
          {
            title: "[Removed]",
            url: "https://removed.example.com",
            source: { name: "Removed" },
          },
        ],
      }),
    })) as unknown as typeof fetch;

    const app = createApp({
      newsRouter: createNewsRouter({
        config: combinedConfig,
        gnewsProvider: createGNewsProvider({
          fetchFn: gnewsFetch,
          now: () => clockMs,
          sleep: jest.fn(async () => undefined),
          articleCache,
        }),
        newsApiProvider: createNewsApiProvider({
          fetchFn: newsApiFetch,
          now: () => clockMs,
          articleCache,
        }),
        articleCache,
        now: () => clockMs,
      }),
    });

    const feedRes = await request(app).get("/api/news?category=Tech&page=1&limit=9");
    expect(feedRes.status).toBe(200);
    expect(feedRes.body.provider).toBe("combined");
    expect(feedRes.body.articles).toHaveLength(3);
    // Newest first (2026-12-02 from NewsAPI comes first)
    expect(feedRes.body.articles[0].title).toBe(
      "Breaking NewsAPI Semiconductor Update"
    );

    const newsApiId = feedRes.body.articles[0].id;
    const detailRes = await request(app).get(`/api/news/${newsApiId}`);
    expect(detailRes.status).toBe(200);
    expect(detailRes.body.id).toBe(newsApiId);
  });
});
