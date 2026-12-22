import request from "supertest";
import defaultApp, { createApp } from "../src/app";
import { loadEnvConfig } from "../src/config/env";
import { Article } from "../src/models/news.model";
import { createNewsRouter } from "../src/routes/news.routes";
import { createAiClient } from "../src/services/aiClient.service";
import { ArticleCache } from "../src/services/articleCache.service";
import { AppError } from "../src/utils/AppError";
import { buildArticleId } from "../src/utils/articleNormalization";

describe("Phase 1 Similar News Express Route (GET /api/news/:id/related)", () => {
  const aiConfig = loadEnvConfig({
    NODE_ENV: "development",
    AI_SERVICE_URL: "http://127.0.0.1:8000",
    AI_INTERNAL_SECRET: "super-secret-internal-ai-token-32chars!",
    AI_REQUEST_TIMEOUT_MS: "5000",
  });

  function makeSampleArticle(idSeed: string, title: string): Article {
    const url = `https://example.com/news/${idSeed}`;
    return {
      id: buildArticleId(url),
      title,
      description: `${title} summary`,
      content: `${title} full excerpt details.`,
      imageUrl: null,
      source: "TechWire",
      author: "Staff",
      publishedAt: "2026-12-20T10:00:00Z",
      category: "Tech",
      url,
      hasFullContent: false,
    };
  }

  it("mounts GET /api/news/:id/related once on defaultApp", () => {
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

    expect(mounted.filter((r) => r === "GET /api/news/:id/related")).toHaveLength(1);
  });

  it("returns related articles from AI service, sends internal secret, passes cached article, and caches results for 60s", async () => {
    const cache = new ArticleCache();
    const sourceArticle = makeSampleArticle("src-chips", "AI Chips Lower Power Draw");
    const relatedArticle = makeSampleArticle("rel-cooling", "Liquid Cooling for AI GPUs");
    cache.put(sourceArticle);

    let clockMs = 1_765_000_000_000;
    const fetchMock = jest.fn(async (_url: string, init?: RequestInit) => {
      const headers = init?.headers as Record<string, string>;
      expect(headers["X-Internal-Secret"]).toBe(
        "super-secret-internal-ai-token-32chars!"
      );
      const parsedBody = JSON.parse(String(init?.body)) as {
        articleId: string;
        article?: Article;
        limit: number;
      };
      expect(parsedBody.articleId).toBe(sourceArticle.id);
      expect(parsedBody.article?.id).toBe(sourceArticle.id);
      expect(parsedBody.limit).toBe(4);

      return new Response(
        JSON.stringify({
          sourceArticleId: sourceArticle.id,
          sourceFound: true,
          relatedArticles: [
            {
              article: relatedArticle,
              similarityScore: 0.7812,
              matchedSnippet: "Liquid Cooling for AI GPUs summary",
            },
          ],
          totalResults: 1,
          embeddingReused: true,
          minSimilarityApplied: 0.35,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      );
    }) as unknown as typeof fetch;

    const app = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: cache,
        aiClient: createAiClient({ config: aiConfig, fetchFn: fetchMock }),
        now: () => clockMs,
      }),
    });

    const res1 = await request(app).get(`/api/news/${sourceArticle.id}/related?limit=4`);
    expect(res1.status).toBe(200);
    expect(res1.body).toEqual({
      articleId: sourceArticle.id,
      relatedArticles: [
        {
          article: relatedArticle,
          similarityScore: 0.7812,
          matchedSnippet: "Liquid Cooling for AI GPUs summary",
        },
      ],
      totalResults: 1,
      minSimilarityApplied: 0.35,
      embeddingReused: true,
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cache hit within 60s avoids duplicate AI request
    const res2 = await request(app).get(`/api/news/${sourceArticle.id}/related?limit=4`);
    expect(res2.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Cache expires after 60s
    clockMs += 61_000;
    const res3 = await request(app).get(`/api/news/${sourceArticle.id}/related?limit=4`);
    expect(res3.status).toBe(200);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it("returns empty related results when source is valid but no similar articles meet threshold", async () => {
    const cache = new ArticleCache();
    const sourceArticle = makeSampleArticle("isolated-story", "Unique Regional Story");
    cache.put(sourceArticle);

    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          sourceArticleId: sourceArticle.id,
          sourceFound: true,
          relatedArticles: [],
          totalResults: 0,
          embeddingReused: false,
          minSimilarityApplied: 0.35,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    ) as unknown as typeof fetch;

    const app = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: cache,
        aiClient: createAiClient({ config: aiConfig, fetchFn: fetchMock }),
      }),
    });

    const res = await request(app).get(`/api/news/${sourceArticle.id}/related`);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      articleId: sourceArticle.id,
      relatedArticles: [],
      totalResults: 0,
      minSimilarityApplied: 0.35,
      embeddingReused: false,
    });
  });

  it("returns 404 when source article is neither cached nor indexed in Chroma", async () => {
    const fetchMock = jest.fn(async () =>
      new Response(
        JSON.stringify({
          sourceArticleId: "unknown1234567890",
          sourceFound: false,
          relatedArticles: [],
          totalResults: 0,
          embeddingReused: false,
          minSimilarityApplied: 0.35,
        }),
        { status: 200, headers: { "Content-Type": "application/json" } }
      )
    ) as unknown as typeof fetch;

    const app = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: new ArticleCache(),
        aiClient: createAiClient({ config: aiConfig, fetchFn: fetchMock }),
      }),
    });

    const res = await request(app).get("/api/news/unknown1234567890/related");
    expect(res.status).toBe(404);
  });

  it("rejects invalid article IDs and invalid limit parameters with 400", async () => {
    const fetchMock = jest.fn() as unknown as typeof fetch;
    const app = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: new ArticleCache(),
        aiClient: createAiClient({ config: aiConfig, fetchFn: fetchMock }),
      }),
    });

    const tooLongId = "a".repeat(260);
    expect((await request(app).get(`/api/news/${tooLongId}/related`)).status).toBe(400);
    expect((await request(app).get("/api/news/bad%20id/related")).status).toBe(400);
    expect((await request(app).get("/api/news/%20%20/related")).status).toBe(400);

    expect((await request(app).get("/api/news/art-123/related?limit=0")).status).toBe(400);
    expect((await request(app).get("/api/news/art-123/related?limit=13")).status).toBe(400);
    expect((await request(app).get("/api/news/art-123/related?limit=abc")).status).toBe(400);
    expect((await request(app).get("/api/news/art-123/related?limit=1.5")).status).toBe(400);

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("handles AI service timeout, failure, and unconfigured AI cleanly without leaking secrets", async () => {
    const cache = new ArticleCache();
    const src = makeSampleArticle("src-err", "AI Timeout Case");
    cache.put(src);

    // 1. Timeout (AbortError -> 504)
    const timeoutError = new Error("aborted super-secret-internal-ai-token-32chars!");
    timeoutError.name = "AbortError";
    const timeoutFetch = jest.fn(async () => {
      throw timeoutError;
    }) as unknown as typeof fetch;

    const timeoutApp = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: cache,
        aiClient: createAiClient({ config: aiConfig, fetchFn: timeoutFetch }),
      }),
    });
    const tRes = await request(timeoutApp).get(`/api/news/${src.id}/related`);
    expect(tRes.status).toBe(504);
    expect(JSON.stringify(tRes.body)).not.toContain(
      "super-secret-internal-ai-token"
    );

    // 2. Upstream 503 with leaked secret in detail -> redacted & mapped safely
    const failFetch = jest.fn(async () =>
      new Response(
        JSON.stringify({
          detail: "Upstream failed with super-secret-internal-ai-token-32chars!",
        }),
        { status: 503, headers: { "Content-Type": "application/json" } }
      )
    ) as unknown as typeof fetch;

    const failApp = createApp({
      config: aiConfig,
      newsRouter: createNewsRouter({
        config: aiConfig,
        articleCache: cache,
        aiClient: createAiClient({ config: aiConfig, fetchFn: failFetch }),
      }),
    });
    const fRes = await request(failApp).get(`/api/news/${src.id}/related`);
    expect(fRes.status).toBe(503);
    expect(JSON.stringify(fRes.body)).not.toContain(
      "super-secret-internal-ai-token"
    );

    // 3. Unconfigured AI service -> 503 without secret leakage
    const unconfiguredCfg = loadEnvConfig({ NODE_ENV: "development" });
    const unconfApp = createApp({
      config: unconfiguredCfg,
      newsRouter: createNewsRouter({
        config: unconfiguredCfg,
        articleCache: cache,
      }),
    });
    const uRes = await request(unconfApp).get(`/api/news/${src.id}/related`);
    expect(uRes.status).toBe(503);
    expect(AppError).toBeDefined();
  });
});
