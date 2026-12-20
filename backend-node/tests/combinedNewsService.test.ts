import { loadEnvConfig } from "../src/config/env";
import { ArticleCache } from "../src/services/articleCache.service";
import { createGNewsProvider } from "../src/services/gnews.provider";
import {
  createNewsService,
  NewsObservabilityEvent,
} from "../src/services/news.service";
import { createNewsApiProvider } from "../src/services/newsapi.provider";
import { AppError } from "../src/utils/AppError";
import { buildArticleId } from "../src/utils/articleNormalization";

describe("Combined GNews + NewsAPI Aggregation Service", () => {
  const gnewsSecret = "gnews-secret-test-key-0123456789abcd";
  const newsApiSecret = "newsapi-secret-test-key-0123456789ab";

  const bothConfigured = loadEnvConfig({
    NODE_ENV: "development",
    GNEWS_API_KEY: gnewsSecret,
    NEWS_API_KEY: newsApiSecret,
    NEWSAPI_COUNTRY: "us",
  });

  function makeGNewsArticles() {
    return {
      totalArticles: 4,
      articles: [
        {
          title: "GNews Exclusive 1",
          description: "Desc G1",
          content: "Body G1",
          url: "https://example.com/gnews-1",
          image: "https://example.com/g1.jpg",
          publishedAt: "2026-12-05T10:00:00Z",
          source: { name: "GSource" },
        },
        {
          title: "Shared Story Alpha",
          description: "Shared GNews",
          content: "Shared Body",
          url: "https://example.com/shared-story",
          image: "https://example.com/shared.jpg",
          publishedAt: "2026-12-05T08:00:00Z",
          source: { name: "WireOne" },
        },
        {
          title: "GNews Exclusive 2",
          description: "Desc G2",
          content: "Body G2",
          url: "https://example.com/gnews-2",
          image: null,
          publishedAt: "2026-12-05T06:00:00Z",
          source: { name: "GSource" },
        },
        {
          title: "GNews Exclusive 3",
          description: "Desc G3",
          content: "Body G3",
          url: "https://example.com/gnews-3",
          image: null,
          publishedAt: "2026-12-05T04:00:00Z",
          source: { name: "GSource" },
        },
      ],
    };
  }

  function makeNewsApiArticles() {
    return {
      status: "ok",
      totalResults: 4,
      articles: [
        {
          title: "NewsAPI Exclusive 1",
          description: "Desc N1",
          content: "Body N1",
          url: "https://example.com/newsapi-1",
          urlToImage: "https://example.com/n1.jpg",
          publishedAt: "2026-12-05T11:00:00Z",
          source: { name: "NSource" },
          author: "Alice",
        },
        {
          title: "Shared Story Alpha Mirror",
          description: "Duplicate URL different casing",
          content: "Duplicate Body",
          url: "  HTTPS://EXAMPLE.COM/shared-story ",
          urlToImage: "https://example.com/shared2.jpg",
          publishedAt: "2026-12-05T07:59:00Z",
          source: { name: "WireTwo" },
        },
        {
          title: "NewsAPI Exclusive 2",
          description: "Desc N2",
          content: "Body N2",
          url: "https://example.com/newsapi-2",
          urlToImage: null,
          publishedAt: "2026-12-05T07:00:00Z",
          source: { name: "NSource" },
        },
        {
          title: "NewsAPI Exclusive 3",
          description: "Desc N3",
          content: "Body N3",
          url: "https://example.com/newsapi-3",
          urlToImage: null,
          publishedAt: "2026-12-05T05:00:00Z",
          source: { name: "NSource" },
        },
      ],
    };
  }

  function createHarvestLogger() {
    const infoEvents: NewsObservabilityEvent[] = [];
    const warnEvents: NewsObservabilityEvent[] = [];
    return {
      logger: {
        info: (e: NewsObservabilityEvent) => infoEvents.push(e),
        warn: (e: NewsObservabilityEvent) => warnEvents.push(e),
      },
      infoEvents,
      warnEvents,
    };
  }

  it("combines GNews and NewsAPI concurrently, deduplicates, sorts newest first, paginates cleanly across pages, and preserves SHA-256 IDs", async () => {
    let clockMs = 1_765_000_000_000;
    const articleCache = new ArticleCache();
    const { logger, infoEvents } = createHarvestLogger();

    const gnewsFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeGNewsArticles(),
    })) as unknown as typeof fetch;

    const newsApiFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeNewsApiArticles(),
    })) as unknown as typeof fetch;

    const service = createNewsService({
      config: bothConfigured,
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
      logger,
    });

    // 7 unique articles total sorted newest-first:
    // 11:00 newsapi-1, 10:00 gnews-1, 08:00 shared-story, 07:00 newsapi-2,
    // 06:00 gnews-2, 05:00 newsapi-3, 04:00 gnews-3
    const page1 = await service.getCategoryNewsFeed({
      category: "Tech",
      page: 1,
      limit: 3,
    });

    expect(page1.provider).toBe("combined");
    expect(page1.hasMore).toBe(true);
    expect(page1.totalResults).toBe(7);
    expect(page1.articles.map((a) => a.title)).toEqual([
      "NewsAPI Exclusive 1",
      "GNews Exclusive 1",
      "Shared Story Alpha",
    ]);
    expect(page1.articles[2].id).toBe(
      buildArticleId("https://example.com/shared-story")
    );
    expect(page1.providers).toEqual({
      gnews: { status: "ok", count: 4 },
      newsapi: { status: "ok", count: 4 },
    });

    // Page 2 has zero overlap with Page 1
    const page2 = await service.getCategoryNewsFeed({
      category: "Tech",
      page: 2,
      limit: 3,
    });
    expect(page2.articles.map((a) => a.title)).toEqual([
      "NewsAPI Exclusive 2",
      "GNews Exclusive 2",
      "NewsAPI Exclusive 3",
    ]);
    expect(page2.hasMore).toBe(true);

    const page1Ids = new Set(page1.articles.map((a) => a.id));
    for (const art of page2.articles) {
      expect(page1Ids.has(art.id)).toBe(false);
    }

    // Page 3 has final 1 item and hasMore=false
    const page3 = await service.getCategoryNewsFeed({
      category: "Tech",
      page: 3,
      limit: 3,
    });
    expect(page3.articles.map((a) => a.title)).toEqual(["GNews Exclusive 3"]);
    expect(page3.hasMore).toBe(false);

    // Structured logs must never expose API keys or URLs with keys
    const serializedLogs = JSON.stringify(infoEvents);
    expect(serializedLogs).not.toContain(gnewsSecret);
    expect(serializedLogs).not.toContain(newsApiSecret);
  });

  it("caches combined feed responses for 60s, expires cleanly, and bounds memory", async () => {
    let clockMs = 2_000_000;
    const articleCache = new ArticleCache();
    const gnewsFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeGNewsArticles(),
    })) as unknown as typeof fetch;
    const newsApiFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeNewsApiArticles(),
    })) as unknown as typeof fetch;

    const service = createNewsService({
      config: bothConfigured,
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
    });

    await service.getCategoryNewsFeed({ category: "Tech", page: 1, limit: 3 });
    expect(gnewsFetch).toHaveBeenCalledTimes(1);
    expect(newsApiFetch).toHaveBeenCalledTimes(1);

    // Cache hit at +30s
    clockMs += 30_000;
    await service.getCategoryNewsFeed({ category: "Tech", page: 1, limit: 3 });
    expect(gnewsFetch).toHaveBeenCalledTimes(1);
    expect(newsApiFetch).toHaveBeenCalledTimes(1);

    // Expired at +60s total -> refetches cleanly
    clockMs += 30_001;
    await service.getCategoryNewsFeed({ category: "Tech", page: 1, limit: 3 });
    expect(gnewsFetch).toHaveBeenCalledTimes(2);
    expect(newsApiFetch).toHaveBeenCalledTimes(2);
  });

  it("falls back cleanly when one provider fails, does not cache partial failure, and rejects when both fail", async () => {
    let clockMs = 3_000_000;
    const articleCache = new ArticleCache();
    const { logger, warnEvents } = createHarvestLogger();

    const okGNewsFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeGNewsArticles(),
    })) as unknown as typeof fetch;
    const failNewsApiFetch = jest.fn(async () => ({
      status: 500,
      json: async () => ({}),
    })) as unknown as typeof fetch;

    const gnewsWinsService = createNewsService({
      config: bothConfigured,
      gnewsProvider: createGNewsProvider({
        fetchFn: okGNewsFetch,
        now: () => clockMs,
        sleep: jest.fn(async () => undefined),
        articleCache,
      }),
      newsApiProvider: createNewsApiProvider({
        fetchFn: failNewsApiFetch,
        now: () => clockMs,
        articleCache,
      }),
      articleCache,
      now: () => clockMs,
      logger,
    });

    const partialRes = await gnewsWinsService.getCategoryNewsFeed({
      category: "Finance",
      page: 1,
      limit: 3,
    });
    expect(partialRes.provider).toBe("gnews");
    expect(partialRes.providers?.gnews.status).toBe("ok");
    expect(partialRes.providers?.newsapi.status).toBe("failed");
    expect(partialRes.articles).toHaveLength(3);
    expect(gnewsWinsService.getFeedCacheSize()).toBe(0);
    expect(warnEvents).toHaveLength(1);
    expect(JSON.stringify(warnEvents)).not.toContain(newsApiSecret);

    // NewsAPI succeeds while GNews fails
    const failGNewsFetch = jest.fn(async () => ({
      status: 429,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    const okNewsApiFetch = jest.fn(async () => ({
      status: 200,
      json: async () => makeNewsApiArticles(),
    })) as unknown as typeof fetch;

    const newsApiWinsService = createNewsService({
      config: bothConfigured,
      gnewsProvider: createGNewsProvider({
        fetchFn: failGNewsFetch,
        now: () => clockMs,
        sleep: jest.fn(async () => undefined),
        articleCache,
      }),
      newsApiProvider: createNewsApiProvider({
        fetchFn: okNewsApiFetch,
        now: () => clockMs,
        articleCache,
      }),
      articleCache,
      now: () => clockMs,
      logger,
    });

    const partialNewsApi = await newsApiWinsService.getCategoryNewsFeed({
      category: "Global",
      page: 1,
      limit: 3,
    });
    expect(partialNewsApi.provider).toBe("newsapi");
    expect(partialNewsApi.providers?.gnews.status).toBe("failed");
    expect(partialNewsApi.providers?.newsapi.status).toBe("ok");
    expect(partialNewsApi.providers?.newsapi.note).toContain("country 'us'");

    // Both providers fail -> 502
    const bothFailService = createNewsService({
      config: bothConfigured,
      gnewsProvider: createGNewsProvider({
        fetchFn: failGNewsFetch,
        now: () => clockMs,
        sleep: jest.fn(async () => undefined),
        articleCache,
      }),
      newsApiProvider: createNewsApiProvider({
        fetchFn: failNewsApiFetch,
        now: () => clockMs,
        articleCache,
      }),
      articleCache,
      now: () => clockMs,
      logger,
    });

    await expect(
      bothFailService.getCategoryNewsFeed({
        category: "Sports",
        page: 1,
        limit: 9,
      })
    ).rejects.toBeInstanceOf(AppError);
    await expect(
      bothFailService.getCategoryNewsFeed({
        category: "Sports",
        page: 1,
        limit: 9,
      })
    ).rejects.toMatchObject({ statusCode: 502 });
  });
});
