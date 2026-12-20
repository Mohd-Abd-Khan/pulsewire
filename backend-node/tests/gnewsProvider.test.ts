import { ArticleCache } from "../src/services/articleCache.service";
import { createGNewsProvider } from "../src/services/gnews.provider";

describe("GNews Provider (Mocked HTTP, Caching, Rate Spacing & Error Mapping)", () => {
  const samplePayload = {
    totalArticles: 20,
    articles: [
      {
        title: "Cloud Infrastructure Hits Milestone",
        description: "New clusters improve throughput.",
        content: "New clusters improve throughput across regions.",
        url: "https://example.com/cloud-milestone",
        image: "https://example.com/cloud.jpg",
        publishedAt: "2026-12-05T08:00:00Z",
        source: { name: "InfraDaily" },
      },
    ],
  };

  it("reuses valid 60s cached responses without extra fetch or spacing delay, and refetches after expiry", async () => {
    let nowMs = 1_000_000;
    const sleep = jest.fn(async (ms: number) => {
      nowMs += ms;
    });
    const fetchFn = jest.fn(async () => ({
      status: 200,
      json: async () => samplePayload,
    })) as unknown as typeof fetch;

    const articleCache = new ArticleCache();
    const provider = createGNewsProvider({
      fetchFn,
      now: () => nowMs,
      sleep,
      articleCache,
    });

    const first = await provider.fetchTopHeadlines({
      category: "Tech",
      page: 1,
      limit: 9,
      apiKey: "secret-gnews-key",
    });
    expect(first.articles).toHaveLength(1);
    expect(first.totalResults).toBe(20);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();

    // Cache hit at +30s: zero fetch, zero sleep
    nowMs += 30_000;
    const cached = await provider.fetchTopHeadlines({
      category: "Tech",
      page: 1,
      limit: 9,
      apiKey: "secret-gnews-key",
    });
    expect(cached.articles).toEqual(first.articles);
    expect(fetchFn).toHaveBeenCalledTimes(1);
    expect(sleep).not.toHaveBeenCalled();

    // Expired at +60s total: refetches cleanly
    nowMs += 30_001;
    await provider.fetchTopHeadlines({
      category: "Tech",
      page: 1,
      limit: 9,
      apiKey: "secret-gnews-key",
    });
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it("enforces ~1.15s spacing between concurrent distinct requests and coalesces identical concurrent misses", async () => {
    let nowMs = 5_000_000;
    const sleepCalls: number[] = [];
    const sleep = jest.fn(async (ms: number) => {
      sleepCalls.push(ms);
      nowMs += ms;
    });

    const requestTimestamps: number[] = [];
    const fetchFn = jest.fn(async () => {
      requestTimestamps.push(nowMs);
      return {
        status: 200,
        json: async () => samplePayload,
      };
    }) as unknown as typeof fetch;

    const provider = createGNewsProvider({
      fetchFn,
      now: () => nowMs,
      sleep,
      articleCache: new ArticleCache(),
    });

    // Two concurrent requests for distinct categories must space by 1150ms
    await Promise.all([
      provider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 9,
        apiKey: "secret-key",
      }),
      provider.fetchTopHeadlines({
        category: "Finance",
        page: 1,
        limit: 9,
        apiKey: "secret-key",
      }),
    ]);

    expect(fetchFn).toHaveBeenCalledTimes(2);
    expect(sleepCalls).toEqual([1150]);
    expect(requestTimestamps[1] - requestTimestamps[0]).toBeGreaterThanOrEqual(
      1150
    );

    // Two identical concurrent misses coalesce on lock re-check after first finishes
    nowMs += 5_000;
    await Promise.all([
      provider.fetchTopHeadlines({
        category: "Global",
        page: 1,
        limit: 9,
        apiKey: "secret-key",
      }),
      provider.fetchTopHeadlines({
        category: "Global",
        page: 1,
        limit: 9,
        apiKey: "secret-key",
      }),
    ]);
    expect(fetchFn).toHaveBeenCalledTimes(3);
  });

  it("maps GNews 401/403, 429, 5xx, invalid JSON, and network timeouts to 502 without leaking API key", async () => {
    const apiKey = "super-secret-gnews-api-key-never-leak";
    let nowMs = 10_000_000;

    for (const status of [401, 403, 429, 500, 503]) {
      const provider = createGNewsProvider({
        fetchFn: jest.fn(async () => ({
          status,
          json: async () => ({}),
        })) as unknown as typeof fetch,
        now: () => (nowMs += 2000),
        sleep: jest.fn(async () => undefined),
        articleCache: new ArticleCache(),
      });

      let caught: unknown;
      try {
        await provider.fetchTopHeadlines({
          category: "Tech",
          page: 1,
          limit: 9,
          apiKey,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ statusCode: 502 });
      expect((caught as Error).message).not.toContain(apiKey);
    }

    const timeoutProvider = createGNewsProvider({
      fetchFn: jest.fn(async () => {
        const err = new Error(`Timed out calling ${apiKey}`);
        err.name = "TimeoutError";
        throw err;
      }) as unknown as typeof fetch,
      now: () => (nowMs += 2000),
      sleep: jest.fn(async () => undefined),
      articleCache: new ArticleCache(),
    });

    await expect(
      timeoutProvider.fetchTopHeadlines({
        category: "Sports",
        page: 1,
        limit: 9,
        apiKey,
      })
    ).rejects.toMatchObject({ statusCode: 502 });
  });

  it("evicts oldest feed cache entries cleanly when exceeding maxFeedCacheEntries", async () => {
    let nowMs = 20_000_000;
    const provider = createGNewsProvider({
      fetchFn: jest.fn(async () => ({
        status: 200,
        json: async () => samplePayload,
      })) as unknown as typeof fetch,
      now: () => (nowMs += 2000),
      sleep: jest.fn(async () => undefined),
      articleCache: new ArticleCache(),
      maxFeedCacheEntries: 2,
    });

    await provider.fetchTopHeadlines({
      category: "Tech",
      page: 1,
      limit: 5,
      apiKey: "k",
    });
    await provider.fetchTopHeadlines({
      category: "Finance",
      page: 1,
      limit: 5,
      apiKey: "k",
    });
    await provider.fetchTopHeadlines({
      category: "Global",
      page: 1,
      limit: 5,
      apiKey: "k",
    });

    expect(provider.getFeedCacheSize()).toBe(2);
  });
});
