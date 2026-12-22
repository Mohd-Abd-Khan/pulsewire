import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { Article, NewsCategory } from "../src/models/news.model";
import { createNewsRouter } from "../src/routes/news.routes";
import { ArticleCache } from "../src/services/articleCache.service";
import { createGNewsProvider } from "../src/services/gnews.provider";
import { createNewsApiProvider } from "../src/services/newsapi.provider";
import { analyzeTrendingTopics } from "../src/services/trendingTopics.service";
import { buildArticleId } from "../src/utils/articleNormalization";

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
  options?: Partial<Article>
): Article {
  const url = options?.url ?? `https://news.example.com/${seed}`;
  return {
    id: options?.id ?? buildArticleId(url),
    title,
    description: options?.description ?? `${title} coverage details.`,
    content: options?.content ?? `${title} full report details.`,
    imageUrl: options?.imageUrl ?? `https://news.example.com/img/${seed}.jpg`,
    source: options?.source ?? "TechLedger",
    author: options?.author ?? "Staff",
    publishedAt: options?.publishedAt ?? hoursAgoIso(2),
    category: options?.category ?? "Tech",
    url,
    hasFullContent: false,
  };
}

describe("Phase 3 Trending Topics Engine (analyzeTrendingTopics)", () => {
  it("extracts meaningful topics, removes journalistic filler, and enforces distinct sources", () => {
    const articles: Article[] = [
      // Meaningful multi-source topic: Nvidia Blackwell (3 distinct sources)
      makeArticle("nb-1", "Nvidia Blackwell GPUs enter full data center rollout", {
        source: "TechLedger",
        publishedAt: hoursAgoIso(1),
        category: "Tech",
      }),
      makeArticle("nb-2", "Cloud hyperscalers adopt Nvidia Blackwell accelerators", {
        source: "ChipMonitor",
        publishedAt: hoursAgoIso(4),
        category: "Tech",
      }),
      makeArticle("nb-3", "Nvidia Blackwell supply improves across enterprise vendors", {
        source: "SiliconWire",
        publishedAt: hoursAgoIso(9),
        category: "Tech",
      }),
      // Single-publisher spam topic ("AlphaGadget") repeated 4 times -> must NOT qualify as trending
      makeArticle("sg-1", "Breaking: AlphaGadget launches new sensor update today", {
        source: "PromoPost",
        publishedAt: hoursAgoIso(1),
      }),
      makeArticle("sg-2", "AlphaGadget software review shows new performance report", {
        source: "PromoPost",
        publishedAt: hoursAgoIso(2),
      }),
      makeArticle("sg-3", "AlphaGadget price cut says analyst report today", {
        source: "PromoPost",
        publishedAt: hoursAgoIso(3),
      }),
      makeArticle("sg-4", "AlphaGadget roadmap details shared in new update", {
        source: "PromoPost",
        publishedAt: hoursAgoIso(4),
      }),
    ];

    const result = analyzeTrendingTopics(articles, {
      window: "24h",
      category: "Tech",
      limit: 8,
      nowMs: NOW_MS,
    });

    expect(result.topics.length).toBeGreaterThanOrEqual(1);
    expect(result.topics[0].topic.toLowerCase()).toContain("nvidia blackwell");
    expect(result.topics[0].articleCount).toBe(3);
    expect(result.topics[0].distinctSourceCount).toBe(3);
    expect(result.topics[0].sources).toHaveLength(3);
    expect(
      result.topics.some((t) => t.topic.toLowerCase().includes("alphagadget"))
    ).toBe(false);
    expect(
      result.topics.some((t) => t.normalizedKey === "breaking" || t.normalizedKey === "report")
    ).toBe(false);
  });

  it("collapses exact and near-duplicate cross-provider copies before counting topic popularity", () => {
    const articles: Article[] = [
      // Duplicate wire copies of identical Reuters article across GNews and NewsAPI (should collapse to 1)
      makeArticle(
        "dup-gnews",
        "Quantum Encryption Standard finalized by global standards group - Reuters",
        {
          url: "https://wire.example.com/quantum-standard?utm_source=gnews",
          source: "Reuters",
          publishedAt: hoursAgoIso(2),
        }
      ),
      makeArticle(
        "dup-newsapi",
        "Quantum Encryption Standard finalized by global standards group",
        {
          url: "https://mirror.example.com/quantum-standard-copy",
          source: "MirrorOutlet",
          publishedAt: hoursAgoIso(2.5),
        }
      ),
      // Only 1 genuinely distinct article -> after collapsing duplicate above, total distinct articles = 1, so NOT trending
    ];

    const singleCollapsed = analyzeTrendingTopics(articles, {
      window: "24h",
      category: "Tech",
      limit: 8,
      nowMs: NOW_MS,
    });
    expect(singleCollapsed.deduplicatedArticlesCount).toBe(1);
    expect(singleCollapsed.topics).toHaveLength(0);

    // Add a genuinely independent 2nd source article covering Quantum Encryption
    articles.push(
      makeArticle(
        "indep-2",
        "Banks prepare migration plans for new Quantum Encryption rules",
        {
          url: "https://finpress.example.com/quantum-migration",
          source: "FinancePress",
          publishedAt: hoursAgoIso(1),
        }
      )
    );

    const withIndependent = analyzeTrendingTopics(articles, {
      window: "24h",
      category: "Tech",
      limit: 8,
      nowMs: NOW_MS,
    });
    expect(withIndependent.deduplicatedArticlesCount).toBe(2);
    expect(withIndependent.topics[0].articleCount).toBe(2);
    expect(withIndependent.topics[0].distinctSourceCount).toBe(2);
  });

  it("ranks more recent and wider multi-source coverage higher and honors 24h vs 7d windows", () => {
    const articles: Article[] = [
      // Topic A: Older coverage inside 7d window (40h & 45h ago) - excluded from 24h
      makeArticle("fed-1", "Federal Reserve signals cautious rate pause", {
        source: "MarketDesk",
        category: "Finance",
        publishedAt: hoursAgoIso(40),
      }),
      makeArticle("fed-2", "Bond yields climb after Federal Reserve minutes", {
        source: "WallStreetPost",
        category: "Finance",
        publishedAt: hoursAgoIso(45),
      }),
      // Topic B: Fresh breaking multi-source coverage inside 24h (1h, 6h, 12h ago)
      makeArticle("oil-1", "OPEC Supply Cuts tighten global energy outlook", {
        source: "GlobalHerald",
        category: "Finance",
        publishedAt: hoursAgoIso(1),
      }),
      makeArticle("oil-2", "Refiners adjust forecasts amid OPEC Supply Cuts", {
        source: "CommodityWatch",
        category: "Finance",
        publishedAt: hoursAgoIso(6),
      }),
      makeArticle("oil-3", "Traders price in extended OPEC Supply Cuts", {
        source: "CapitalDaily",
        category: "Finance",
        publishedAt: hoursAgoIso(12),
      }),
    ];

    const res24h = analyzeTrendingTopics(articles, {
      window: "24h",
      category: "Finance",
      limit: 8,
      nowMs: NOW_MS,
    });
    expect(res24h.articlesAnalyzed).toBe(3);
    expect(res24h.topics).toHaveLength(1);
    expect(res24h.topics[0].topic.toLowerCase()).toContain("opec supply");

    const res7d = analyzeTrendingTopics(articles, {
      window: "7d",
      category: "Finance",
      limit: 8,
      nowMs: NOW_MS,
    });
    expect(res7d.articlesAnalyzed).toBe(5);
    expect(res7d.topics.length).toBeGreaterThanOrEqual(2);
    expect(res7d.topics[0].topic.toLowerCase()).toContain("opec supply");
    expect(res7d.topics[0].trendScore).toBeGreaterThan(res7d.topics[1].trendScore);
    expect(res7d.windowCoverage.isPartialCoverage).toBe(true);
    expect(res7d.windowCoverage.notice).toMatch(/breaking\/recent/i);
  });

  it("handles missing descriptions, invalid timestamps, and missing publishers safely", () => {
    const articles: Article[] = [
      makeArticle("meta-1", "Solar Battery Storage deployment accelerates", {
        description: "",
        source: "GridNews",
        publishedAt: "",
      }),
      makeArticle("meta-2", "Utilities expand Solar Battery Storage capacity", {
        description: "",
        source: "EnergyDaily",
        publishedAt: "not-a-valid-date",
      }),
      makeArticle("meta-3", "Investors back Solar Battery Storage startups", {
        description: "",
        source: "Unknown Source",
        publishedAt: hoursAgoIso(3),
      }),
      // Two articles solely with Unknown Source must NOT fake distinctSourceCount >= 2
      makeArticle("unk-1", "Mystery Asteroid passes Earth orbit", {
        source: "Unknown Source",
        publishedAt: hoursAgoIso(2),
      }),
      makeArticle("unk-2", "Astronomers track Mystery Asteroid trajectory", {
        source: "",
        publishedAt: hoursAgoIso(3),
      }),
    ];

    const res = analyzeTrendingTopics(articles, {
      window: "24h",
      category: "Tech",
      limit: 8,
      nowMs: NOW_MS,
    });

    expect(res.topics.length).toBeGreaterThanOrEqual(1);
    const solar = res.topics.find((t) =>
      t.topic.toLowerCase().includes("solar battery")
    );
    expect(solar).toBeDefined();
    expect(solar!.articleCount).toBe(3);
    expect(solar!.distinctSourceCount).toBe(2); // Unknown Source excluded from verified count
    expect(
      res.topics.some((t) => t.topic.toLowerCase().includes("mystery asteroid"))
    ).toBe(false);
  });

  it("normalizes temporalSpread strictly within [0, 1] across 1, 2, 4, and 6 occupied buckets and varying article counts", () => {
    const headlineAngles = [
      "achieves sustained plasma milestone",
      "secures grid operator funding commitments",
      "passes European safety inspection tests",
      "expands magnet supply chain partners",
      "enters utility pilot phase in Texas",
      "lowers commercial cooling requirements",
      "attracts university engineering grants",
      "publishes peer reviewed thermal benchmarks",
    ];

    const buildSpreadArticles = (
      prefix: string,
      topicPhrase: string,
      hoursList: number[]
    ): Article[] =>
      hoursList.map((hrs, idx) =>
        makeArticle(
          `${prefix}-${idx}`,
          `${topicPhrase} ${headlineAngles[idx % headlineAngles.length]}`,
          {
            source: `Publisher${idx + 1}`,
            category: "Tech",
            publishedAt: hoursAgoIso(hrs),
          }
        )
      );

    // 6 articles across 1, 2, 4, and 6 distinct 4h buckets inside 24h window:
    // Buckets (from nowMs): [24..20h)=0, [20..16h)=1, [16..12h)=2, [12..8h)=3, [8..4h)=4, [4..0h]=5
    const oneBucket = analyzeTrendingTopics(
      buildSpreadArticles("b1", "Fusion Reactor Core", [1, 1.2, 1.4, 1.6, 1.8, 2.0]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );
    const twoBuckets = analyzeTrendingTopics(
      buildSpreadArticles("b2", "Fusion Reactor Core", [1, 1.2, 1.4, 5, 5.2, 5.4]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );
    const fourBuckets = analyzeTrendingTopics(
      buildSpreadArticles("b4", "Fusion Reactor Core", [1, 5, 9, 13, 1.5, 5.5]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );
    const sixBuckets = analyzeTrendingTopics(
      buildSpreadArticles("b6", "Fusion Reactor Core", [1, 5, 9, 13, 17, 21]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );

    const spread1 = oneBucket.topics[0].scoreBreakdown.temporalSpread;
    const spread2 = twoBuckets.topics[0].scoreBreakdown.temporalSpread;
    const spread4 = fourBuckets.topics[0].scoreBreakdown.temporalSpread;
    const spread6 = sixBuckets.topics[0].scoreBreakdown.temporalSpread;

    expect(spread1).toBeCloseTo(1 / 6, 4);
    expect(spread2).toBeCloseTo(2 / 6, 4);
    expect(spread4).toBeCloseTo(4 / 6, 4);
    expect(spread6).toBe(1);

    for (const res of [oneBucket, twoBuckets, fourBuckets, sixBuckets]) {
      const topic = res.topics[0];
      expect(topic.scoreBreakdown.temporalSpread).toBeGreaterThanOrEqual(0);
      expect(topic.scoreBreakdown.temporalSpread).toBeLessThanOrEqual(1);
      expect(Number.isFinite(topic.trendScore)).toBe(true);
      expect(topic.trendScore).toBeGreaterThanOrEqual(0);
      expect(topic.trendScore).toBeLessThanOrEqual(100);
    }

    // Varying article counts (2, 4, 8 articles) never exceed 1 for temporalSpread or 100 for trendScore
    const twoArticlesTwoBuckets = analyzeTrendingTopics(
      buildSpreadArticles("c2", "Quantum Chip Design", [1, 5]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );
    const fourArticlesTwoBuckets = analyzeTrendingTopics(
      buildSpreadArticles("c4", "Quantum Chip Design", [1, 1.5, 5, 5.5]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );
    const eightArticlesSixBuckets = analyzeTrendingTopics(
      buildSpreadArticles("c8", "Quantum Chip Design", [1, 2, 5, 9, 13, 17, 21, 22]),
      { window: "24h", category: "Tech", limit: 5, nowMs: NOW_MS }
    );

    expect(twoArticlesTwoBuckets.topics[0].scoreBreakdown.temporalSpread).toBe(1);
    expect(fourArticlesTwoBuckets.topics[0].scoreBreakdown.temporalSpread).toBe(0.5);
    expect(eightArticlesSixBuckets.topics[0].scoreBreakdown.temporalSpread).toBe(1);
    expect(eightArticlesSixBuckets.topics[0].trendScore).toBeGreaterThan(
      fourArticlesTwoBuckets.topics[0].trendScore
    );
    expect(eightArticlesSixBuckets.topics[0].trendScore).toBeLessThanOrEqual(100);
  });
});

describe("Phase 3 Trending Topics Express Route (GET /api/news/trending)", () => {
  const combinedConfig = loadEnvConfig({
    NODE_ENV: "development",
    GNEWS_API_KEY: "mock-gnews-key-0123456789abcdef",
    NEWS_API_KEY: "mock-newsapi-key-0123456789abcdef",
    NEWSAPI_COUNTRY: "us",
  });

  function makeFeedPayloads() {
    const gnewsTech = {
      totalArticles: 2,
      articles: [
        {
          title: "OpenAI Reasoning Models expand developer access",
          description: "New API capabilities target complex coding tasks.",
          content: "Detailed benchmark overview.",
          url: "https://gnews.example.com/openai-reasoning-1",
          image: "https://gnews.example.com/img1.jpg",
          publishedAt: hoursAgoIso(1),
          source: { name: "TechLedger" },
        },
        {
          title: "Solar Microgrids stabilize rural power delivery",
          description: "Grid resilience improves across pilot regions.",
          content: "Rural grid investment details.",
          url: "https://gnews.example.com/microgrids-1",
          image: null,
          publishedAt: hoursAgoIso(4),
          source: { name: "PowerToday" },
        },
      ],
    };

    const newsApiTech = {
      status: "ok",
      totalResults: 1,
      articles: [
        {
          title: "Enterprises test OpenAI Reasoning Models in production",
          description: "Engineering teams measure latency and cost trade-offs.",
          content: "Production rollout observations.",
          url: "https://newsapi.example.com/openai-reasoning-2",
          urlToImage: "https://newsapi.example.com/img2.jpg",
          publishedAt: hoursAgoIso(3),
          source: { name: "CloudDigest" },
        },
      ],
    };

    const gnewsSports = {
      totalArticles: 1,
      articles: [
        {
          title: "Champions League quarterfinal draw sets headline clashes",
          description: "European clubs prepare for knockout stage fixtures.",
          content: "Matchups confirmed in Nyon.",
          url: "https://gnews.example.com/ucl-draw-1",
          image: null,
          publishedAt: hoursAgoIso(2),
          source: { name: "PitchReport" },
        },
      ],
    };

    const newsApiSports = {
      status: "ok",
      totalResults: 1,
      articles: [
        {
          title: "Managers react to Champions League knockout draw",
          description: "Tactical previews ahead of first leg fixtures.",
          content: "Team fitness updates ahead of Champions League.",
          url: "https://newsapi.example.com/ucl-draw-2",
          urlToImage: null,
          publishedAt: hoursAgoIso(5),
          source: { name: "StadiumWire" },
        },
      ],
    };

    return { gnewsTech, newsApiTech, gnewsSports, newsApiSports };
  }

  function buildTrendingApp(options?: {
    gnewsFailForCategories?: NewsCategory[];
    newsApiFailAll?: boolean;
    emptyAll?: boolean;
    config?: ReturnType<typeof loadEnvConfig>;
    articleCache?: ArticleCache;
  }) {
    let clockMs = NOW_MS;
    const payloads = makeFeedPayloads();
    const articleCache = options?.articleCache ?? new ArticleCache();

    const gnewsFetch = jest.fn(async (rawUrl: string) => {
      if (options?.emptyAll) {
        return {
          status: 200,
          json: async () => ({ totalArticles: 0, articles: [] }),
        } as Response;
      }
      const url = new URL(rawUrl);
      const topic = url.searchParams.get("category");
      if (
        options?.gnewsFailForCategories?.some(
          (cat) =>
            (cat === "Tech" && topic === "technology") ||
            (cat === "Finance" && topic === "business") ||
            (cat === "Global" && topic === "world") ||
            (cat === "Sports" && topic === "sports")
        )
      ) {
        return { status: 429, json: async () => ({}) } as Response;
      }
      if (topic === "technology") {
        return { status: 200, json: async () => payloads.gnewsTech } as Response;
      }
      if (topic === "sports") {
        return { status: 200, json: async () => payloads.gnewsSports } as Response;
      }
      return {
        status: 200,
        json: async () => ({ totalArticles: 0, articles: [] }),
      } as Response;
    }) as unknown as typeof fetch;

    const newsApiFetch = jest.fn(async (rawUrl: string) => {
      if (options?.newsApiFailAll) {
        return { status: 429, json: async () => ({}) } as Response;
      }
      if (options?.emptyAll) {
        return {
          status: 200,
          json: async () => ({ status: "ok", totalResults: 0, articles: [] }),
        } as Response;
      }
      const url = new URL(rawUrl);
      const category = url.searchParams.get("category");
      if (category === "technology") {
        return { status: 200, json: async () => payloads.newsApiTech } as Response;
      }
      if (category === "sports") {
        return { status: 200, json: async () => payloads.newsApiSports } as Response;
      }
      return {
        status: 200,
        json: async () => ({ status: "ok", totalResults: 0, articles: [] }),
      } as Response;
    }) as unknown as typeof fetch;

    const gnewsProvider = createGNewsProvider({
      fetchFn: gnewsFetch,
      now: () => clockMs,
      sleep: jest.fn(async () => undefined),
      requestSpacingMs: 0,
      articleCache,
    });
    const newsApiProvider = createNewsApiProvider({
      fetchFn: newsApiFetch,
      now: () => clockMs,
      articleCache,
    });

    const app = createApp({
      newsRouter: createNewsRouter({
        config: options?.config ?? combinedConfig,
        gnewsProvider,
        newsApiProvider,
        articleCache,
        now: () => clockMs,
        trendingCacheTtlMs: 120_000,
      }),
    });

    return {
      app,
      gnewsFetch,
      newsApiFetch,
      advanceClock: (ms: number) => {
        clockMs += ms;
      },
    };
  }

  it("mounts GET /api/news/trending once on defaultApp before /:id", () => {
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

    const trendingIdx = newsPaths.indexOf("/trending");
    const detailIdx = newsPaths.indexOf("/:id");
    expect(trendingIdx).toBeGreaterThanOrEqual(0);
    expect(detailIdx).toBeGreaterThan(trendingIdx);
  });

  it("returns trending topics across all categories and supports category filtering", async () => {
    const { app } = buildTrendingApp();

    const allRes = await request(app).get("/api/news/trending?window=24h&category=all&limit=5");
    expect(allRes.status).toBe(200);
    expect(allRes.body).toMatchObject({
      window: "24h",
      category: "all",
      limit: 5,
      cacheHit: false,
      dataSource: "providers",
    });
    expect(allRes.body.topics.length).toBeGreaterThanOrEqual(2);
    const topicNames = (allRes.body.topics as Array<{ topic: string }>).map((t) =>
      t.topic.toLowerCase()
    );
    expect(topicNames.some((t) => t.includes("openai reasoning"))).toBe(true);
    expect(topicNames.some((t) => t.includes("champions league"))).toBe(true);

    // Contract shape check on first topic
    const top = allRes.body.topics[0];
    expect(typeof top.topic).toBe("string");
    expect(typeof top.trendScore).toBe("number");
    expect(top.articleCount).toBeGreaterThanOrEqual(2);
    expect(top.distinctSourceCount).toBeGreaterThanOrEqual(2);
    expect(top.representativeArticle).toHaveProperty("id");
    expect(Array.isArray(top.relatedArticleIds)).toBe(true);
    expect(Array.isArray(top.sampleArticles)).toBe(true);
    expect(top.scoreBreakdown).toMatchObject({
      volume: expect.any(Number),
      sourceDiversity: expect.any(Number),
      recency: expect.any(Number),
      temporalSpread: expect.any(Number),
      categoryRelevance: expect.any(Number),
    });

    // Category filter returns only Tech trending topics
    const techRes = await request(app).get("/api/news/trending?window=24h&category=Tech&limit=5");
    expect(techRes.status).toBe(200);
    expect(techRes.body.category).toBe("Tech");
    expect(
      (techRes.body.topics as Array<{ category: string }>).every(
        (t) => t.category === "Tech"
      )
    ).toBe(true);
    expect(
      (techRes.body.topics as Array<{ topic: string }>).some((t) =>
        t.topic.toLowerCase().includes("champions league")
      )
    ).toBe(false);
  });

  it("rejects invalid query parameters cleanly with HTTP 400", async () => {
    const { app } = buildTrendingApp();

    const badWindow = await request(app).get("/api/news/trending?window=30d");
    expect(badWindow.status).toBe(400);

    const badCategory = await request(app).get("/api/news/trending?category=Crypto");
    expect(badCategory.status).toBe(400);

    const badLimitZero = await request(app).get("/api/news/trending?limit=0");
    expect(badLimitZero.status).toBe(400);

    const badLimitHigh = await request(app).get("/api/news/trending?limit=50");
    expect(badLimitHigh.status).toBe(400);

    const badLimitAlpha = await request(app).get("/api/news/trending?limit=abc");
    expect(badLimitAlpha.status).toBe(400);
  });

  it("uses separate cache keys per window/category, coalesces concurrent requests, and respects TTL", async () => {
    const { app, gnewsFetch, newsApiFetch, advanceClock } = buildTrendingApp();

    // Two concurrent cold requests for window=24h&category=Tech should trigger only 1 fetch per provider
    const [resA, resB] = await Promise.all([
      request(app).get("/api/news/trending?window=24h&category=Tech&limit=5"),
      request(app).get("/api/news/trending?window=24h&category=Tech&limit=3"),
    ]);
    expect(resA.status).toBe(200);
    expect(resB.status).toBe(200);
    expect(gnewsFetch).toHaveBeenCalledTimes(1);
    expect(newsApiFetch).toHaveBeenCalledTimes(1);

    // Subsequent call with different limit for same window+category hits cache cleanly
    const cachedHit = await request(app).get(
      "/api/news/trending?window=24h&category=Tech&limit=2"
    );
    expect(cachedHit.status).toBe(200);
    expect(cachedHit.body.cacheHit).toBe(true);
    expect(cachedHit.body.limit).toBe(2);
    expect(gnewsFetch).toHaveBeenCalledTimes(1);

    // Separate window key (7d) computes independently (reusing 60s feed cache if < 60s)
    const sevenDayRes = await request(app).get(
      "/api/news/trending?window=7d&category=Tech&limit=5"
    );
    expect(sevenDayRes.status).toBe(200);
    expect(sevenDayRes.body.window).toBe("7d");
    expect(sevenDayRes.body.cacheHit).toBe(false);

    // Expire trending cache TTL (120s) + feed cache TTL (60s) -> refreshes upstream once
    advanceClock(125_000);
    const refreshed = await request(app).get(
      "/api/news/trending?window=24h&category=Tech&limit=5"
    );
    expect(refreshed.status).toBe(200);
    expect(refreshed.body.cacheHit).toBe(false);
    expect(gnewsFetch).toHaveBeenCalledTimes(2);
  });

  it("handles empty upstream feeds and partial provider failures gracefully", async () => {
    // 1. Empty upstream feeds -> predictable 200 empty response
    const { app: emptyApp } = buildTrendingApp({ emptyAll: true });
    const emptyRes = await request(emptyApp).get("/api/news/trending?category=Tech");
    expect(emptyRes.status).toBe(200);
    expect(emptyRes.body.topics).toEqual([]);
    expect(emptyRes.body.totalTopics).toBe(0);
    expect(emptyRes.body.articlesAnalyzed).toBe(0);
    expect(emptyRes.body.windowCoverage.isPartialCoverage).toBe(true);

    // 2. Partial provider outage: NewsAPI 429 + GNews Finance/Global 429 -> Tech & Sports still serve from GNews
    const { app: partialApp } = buildTrendingApp({
      newsApiFailAll: true,
      gnewsFailForCategories: ["Finance"],
    });
    const partialRes = await request(partialApp).get("/api/news/trending?category=all");
    expect(partialRes.status).toBe(200);
    expect(partialRes.body.providers.gnews.status).toBe("ok");
    expect(partialRes.body.providers.newsapi.status).toBe("failed");

    // 3. Complete provider outage WITH populated ArticleCache -> cache_fallback 200
    const seededCache = new ArticleCache();
    seededCache.putMany([
      makeArticle("c1", "Battery Recycling plants scale nationwide", {
        source: "GreenWire",
        category: "Tech",
        publishedAt: hoursAgoIso(2),
      }),
      makeArticle("c2", "Automakers invest in Battery Recycling hubs", {
        source: "AutoLedger",
        category: "Tech",
        publishedAt: hoursAgoIso(4),
      }),
    ]);
    const { app: fallbackApp } = buildTrendingApp({
      newsApiFailAll: true,
      gnewsFailForCategories: ["Tech"],
      articleCache: seededCache,
    });
    const fallbackRes = await request(fallbackApp).get("/api/news/trending?category=Tech");
    expect(fallbackRes.status).toBe(200);
    expect(fallbackRes.body.dataSource).toBe("cache_fallback");
    expect(fallbackRes.body.topics.length).toBeGreaterThanOrEqual(1);
    expect(fallbackRes.body.topics[0].topic.toLowerCase()).toContain(
      "battery recycling"
    );

    // 4. Complete provider outage WITHOUT cache -> safe 502 error
    const { app: outageApp } = buildTrendingApp({
      newsApiFailAll: true,
      gnewsFailForCategories: ["Tech"],
    });
    const outageRes = await request(outageApp).get("/api/news/trending?category=Tech");
    expect(outageRes.status).toBe(502);
    expect(JSON.stringify(outageRes.body)).not.toContain("mock-gnews-key");
  });
});
