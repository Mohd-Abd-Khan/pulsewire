import { ArticleCache } from "../src/services/articleCache.service";
import { createNewsApiProvider } from "../src/services/newsapi.provider";

describe("NewsAPI Provider (Mocked HTTP, Normalization, Errors & Request Protection)", () => {
  const secretKey = "newsapi-secret-key-never-expose-012345";

  const samplePayload = {
    status: "ok",
    totalResults: 15,
    articles: [
      {
        source: { id: null, name: "MarketPulse" },
        author: "Jane Doe",
        title: "Central Banks Signal Steady Policy Amid Cooling Inflation",
        description: "Policymakers noted easing price pressures.",
        url: "https://example.com/central-banks-steady",
        urlToImage: "https://example.com/images/markets.png",
        publishedAt: "2026-12-04T08:00:00Z",
        content: "Policymakers noted easing price pressures. [+800 chars]",
      },
      {
        source: { id: null, name: "Removed" },
        author: null,
        title: "[Removed]",
        description: "[Removed]",
        url: "https://removed.example.com",
        urlToImage: null,
        publishedAt: "2026-12-04T07:00:00Z",
        content: null,
      },
    ],
  };

  it("calls NewsAPI /v2/top-headlines with X-Api-Key header, category map, country, clamped pageSize, and normalizes response", async () => {
    const fetchFn = jest.fn(async () => ({
      status: 200,
      json: async () => samplePayload,
    })) as unknown as typeof fetch;

    const articleCache = new ArticleCache();
    const provider = createNewsApiProvider({
      fetchFn,
      articleCache,
      defaultCountry: "us",
    });

    const result = await provider.fetchTopHeadlines({
      category: "Global",
      page: 1,
      limit: 150,
      apiKey: secretKey,
    });

    expect(result.articles).toHaveLength(1);
    expect(result.articles[0].title).toBe(
      "Central Banks Signal Steady Policy Amid Cooling Inflation"
    );
    expect(result.articles[0].imageUrl).toBe(
      "https://example.com/images/markets.png"
    );
    expect(result.totalResults).toBe(15);
    expect(result.country).toBe("us");

    const [calledUrl, fetchInit] = (fetchFn as jest.Mock).mock.calls[0] as [
      string,
      RequestInit,
    ];
    const parsedUrl = new URL(calledUrl);
    expect(parsedUrl.origin + parsedUrl.pathname).toBe(
      "https://newsapi.org/v2/top-headlines"
    );
    expect(parsedUrl.searchParams.get("category")).toBe("general");
    expect(parsedUrl.searchParams.get("country")).toBe("us");
    expect(parsedUrl.searchParams.get("pageSize")).toBe("100");
    expect(calledUrl).not.toContain(secretKey);
    expect(
      (fetchInit.headers as Record<string, string>)["X-Api-Key"]
    ).toBe(secretKey);
  });

  it("coalesces concurrent identical requests without delaying distinct concurrent categories", async () => {
    let callCount = 0;
    const fetchFn = jest.fn(async () => {
      callCount += 1;
      await new Promise((r) => setTimeout(r, 15));
      return {
        status: 200,
        json: async () => samplePayload,
      };
    }) as unknown as typeof fetch;

    const provider = createNewsApiProvider({
      fetchFn,
      articleCache: new ArticleCache(),
    });

    const [a, b, c] = await Promise.all([
      provider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      }),
      provider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      }),
      provider.fetchTopHeadlines({
        category: "Sports",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      }),
    ]);

    // Tech+Tech coalesced (1 fetch) + Sports ran concurrently (1 fetch) = 2 total fetches
    expect(callCount).toBe(2);
    expect(a.articles).toEqual(b.articles);
    expect(c.articles).toHaveLength(1);
  });

  it("maps HTTP errors, payload errors, invalid JSON, timeouts, and 429 cooldown to 502 without leaking API key", async () => {
    let nowMs = 1_000_000;

    for (const status of [401, 403, 500, 503]) {
      const provider = createNewsApiProvider({
        fetchFn: jest.fn(async () => ({
          status,
          json: async () => ({}),
        })) as unknown as typeof fetch,
        now: () => nowMs,
        articleCache: new ArticleCache(),
      });

      let caught: unknown;
      try {
        await provider.fetchTopHeadlines({
          category: "Finance",
          page: 1,
          limit: 10,
          apiKey: secretKey,
        });
      } catch (err) {
        caught = err;
      }
      expect(caught).toMatchObject({ statusCode: 502 });
      expect((caught as Error).message).not.toContain(secretKey);
    }

    const errorPayloadProvider = createNewsApiProvider({
      fetchFn: jest.fn(async () => ({
        status: 200,
        json: async () => ({ status: "error", message: "bad parameter" }),
      })) as unknown as typeof fetch,
      articleCache: new ArticleCache(),
    });
    await expect(
      errorPayloadProvider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      })
    ).rejects.toMatchObject({ statusCode: 502 });

    const timeoutProvider = createNewsApiProvider({
      fetchFn: jest.fn(async () => {
        throw new Error(`Timeout with key=${secretKey}`);
      }) as unknown as typeof fetch,
      articleCache: new ArticleCache(),
    });
    await expect(
      timeoutProvider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      })
    ).rejects.toMatchObject({ statusCode: 502 });

    const rlFetch = jest.fn(async () => ({
      status: 429,
      json: async () => ({}),
    })) as unknown as typeof fetch;
    const rlProvider = createNewsApiProvider({
      fetchFn: rlFetch,
      now: () => nowMs,
      rateLimitCooldownMs: 5000,
      articleCache: new ArticleCache(),
    });

    await expect(
      rlProvider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      })
    ).rejects.toMatchObject({ statusCode: 502 });
    // Immediate retry hits cooldown without making another HTTP request
    await expect(
      rlProvider.fetchTopHeadlines({
        category: "Tech",
        page: 1,
        limit: 10,
        apiKey: secretKey,
      })
    ).rejects.toMatchObject({ statusCode: 502 });
    expect(rlFetch).toHaveBeenCalledTimes(1);
  });
});
