import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  TrendingView,
  clearTrendingCache,
} from "../src/components/TrendingView";
import { AuthProvider } from "../src/context/AuthContext";
import type { PublicUser } from "../src/types/auth";
import type { Article, TrendingTopic, TrendingTopicsResponse } from "../src/types/news";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeArticle(id: string, title: string, category = "Tech", source = "TechLedger"): Article {
  return {
    id,
    title,
    description: `${title} summary`,
    content: `${title} full body text.`,
    imageUrl: `https://example.com/images/${id}.jpg`,
    source,
    author: "Staff",
    publishedAt: "2026-12-22T10:00:00Z",
    category,
    url: `https://example.com/${id}`,
    hasFullContent: false,
  };
}

function makeTopic(
  topic: string,
  category: string,
  score: number,
  sampleArticles: Article[],
  overrides: Partial<TrendingTopic> = {}
): TrendingTopic {
  return {
    topic,
    normalizedKey: topic.toLowerCase(),
    category,
    articleCount: sampleArticles.length,
    distinctSourceCount: new Set(sampleArticles.map((a) => a.source)).size,
    sources: Array.from(new Set(sampleArticles.map((a) => a.source))),
    trendScore: score,
    latestPublishedAt: "2026-12-22T10:30:00Z",
    representativeArticle: sampleArticles[0] ?? null,
    relatedArticleIds: sampleArticles.map((a) => a.id),
    sampleArticles,
    ...overrides,
  };
}

function makeTrendingPayload(
  topics: TrendingTopic[],
  overrides: Partial<TrendingTopicsResponse> = {}
): TrendingTopicsResponse {
  return {
    topics,
    window: "24h",
    category: "all",
    limit: 8,
    totalTopics: topics.length,
    articlesAnalyzed: 12,
    deduplicatedArticlesCount: 10,
    generatedAt: "2026-12-22T12:00:00Z",
    cacheHit: false,
    dataSource: "providers",
    windowCoverage: {
      requestedWindow: "24h",
      oldestArticleAt: "2026-12-22T02:00:00Z",
      newestArticleAt: "2026-12-22T11:30:00Z",
      actualSpanHours: 9.5,
      isPartialCoverage: false,
      notice: null,
    },
    ...overrides,
  };
}

const sampleUser: PublicUser = {
  id: "user-trend-1",
  email: "reader@example.com",
  name: "Trend Reader",
  avatarUrl: null,
  authProviders: ["local"],
  isEmailVerified: true,
  preferences: {
    preferredCategories: ["Tech", "Finance"],
    defaultCategory: "Tech",
    preferredTopics: ["ai"],
    theme: "system",
    summaryLength: "medium",
  },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

describe("Phase 4 Trending Topics Frontend Integration", () => {
  beforeEach(() => {
    clearTrendingCache();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("navigates to Trending via Header, renders topic metadata, switches selected topic, and opens articles in Reading Mode with history tracking", async () => {
    const aiArt1 = makeArticle("art-ai-1", "Nvidia Blackwell enters data centers", "Tech", "TechLedger");
    const aiArt2 = makeArticle("art-ai-2", "Hyperscalers adopt Blackwell GPUs", "Tech", "ChipMonitor");
    const uclArt1 = makeArticle("art-ucl-1", "Champions League quarterfinal draw complete", "Sports", "PitchReport");
    const uclArt2 = makeArticle("art-ucl-2", "Managers preview Champions League ties", "Sports", "StadiumWire");

    const trendingPayload = makeTrendingPayload([
      makeTopic("Nvidia Blackwell", "Tech", 78, [aiArt1, aiArt2]),
      makeTopic("Champions League", "Sports", 64, [uclArt1, uclArt2]),
    ]);

    const historyPosts: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-trend", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, { status: "ok", database: { status: "connected" } });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: [aiArt1],
          page: 1,
          limit: 9,
          totalResults: 1,
          hasMore: false,
          category: "Tech",
          provider: "combined",
        });
      }
      if (url === "/api/bookmarks") {
        return jsonResponse(200, { bookmarks: [], count: 0 });
      }
      if (url === "/api/history" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, { history: [], count: 0 });
      }
      if (url === "/api/history" && init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}")) as { articleId: string };
        historyPosts.push(body.articleId);
        return jsonResponse(200, {
          message: "Added to reading history.",
          entry: {
            userId: sampleUser.id,
            articleId: body.articleId,
            viewedAt: "2026-12-22T12:05:00Z",
            article: uclArt1,
          },
        });
      }
      if (url.startsWith("/api/news/trending?")) {
        return jsonResponse(200, trendingPayload);
      }
      if (url.includes("/related?")) {
        return jsonResponse(200, {
          articleId: uclArt1.id,
          relatedArticles: [],
          totalResults: 0,
          minSimilarityApplied: 0.25,
          embeddingReused: false,
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    // Wait for initial public feed render, then navigate to Trending tab
    expect(
      await screen.findByText("Nvidia Blackwell enters data centers")
    ).toBeInTheDocument();

    fireEvent.click(screen.getByText("Trending").closest("button")!);

    expect(
      await screen.findByText("Trending Topics", { selector: "h1" })
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/trending");

    // Verify metadata (Momentum score without fake %, article count, publisher count)
    expect(screen.getByText("Momentum 78")).toBeInTheDocument();
    expect(screen.queryByText("78%")).not.toBeInTheDocument();
    expect(screen.getAllByText("2 articles").length).toBeGreaterThanOrEqual(1);
    expect(screen.getAllByText("2 publishers").length).toBeGreaterThanOrEqual(1);

    // First topic sample articles render by default; click second topic ("Champions League")
    expect(document.getElementById("selected-topic-heading")?.textContent).toBe(
      "Nvidia Blackwell"
    );
    const sportsTopicBtn = screen
      .getByText("Champions League", { selector: "h3" })
      .closest("button");
    expect(sportsTopicBtn).not.toBeNull();
    fireEvent.click(sportsTopicBtn!);

    await waitFor(() => {
      expect(document.getElementById("selected-topic-heading")?.textContent).toBe(
        "Champions League"
      );
      expect(sportsTopicBtn).toHaveAttribute("aria-pressed", "true");
    });

    const sampleHeadline = screen.getByText(
      "Champions League quarterfinal draw complete",
      { selector: "h3" }
    );
    expect(sampleHeadline).toBeInTheDocument();

    // Selecting a topic reuses sampleArticles without calling /api/news?
    const feedCallsBeforeOpen = fetchSpy.mock.calls.filter(([u]) =>
      String(u).startsWith("/api/news?")
    ).length;
    expect(feedCallsBeforeOpen).toBe(1);

    // Click representative article inside Selected Topic Coverage -> opens ReadingModal & records history
    fireEvent.click(sampleHeadline);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await waitFor(() => {
      expect(historyPosts).toContain("art-ucl-1");
    });
  });

  it("supports 24h vs 7d windows with partial coverage disclosure and category/limit filters", async () => {
    const finArt = makeArticle("fin-1", "Federal Reserve signals cautious stance", "Finance", "MarketDesk");
    const techArt = makeArticle("tech-1", "Open Silicon chips expand", "Tech", "ChipDaily");

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = new URL(String(input), "http://localhost");
      const win = url.searchParams.get("window");
      const cat = url.searchParams.get("category");
      const lim = url.searchParams.get("limit");

      if (win === "7d") {
        return jsonResponse(
          200,
          makeTrendingPayload([makeTopic("Federal Reserve", "Finance", 62, [finArt])], {
            window: "7d",
            category: (cat as "all" | "Finance") ?? "all",
            limit: Number(lim ?? 8),
            windowCoverage: {
              requestedWindow: "7d",
              oldestArticleAt: "2026-12-21T10:00:00Z",
              newestArticleAt: "2026-12-22T11:00:00Z",
              actualSpanHours: 25,
              isPartialCoverage: true,
              notice: "Upstream feeds reflect recent headlines rather than 7-day archive.",
            },
          })
        );
      }

      if (cat === "Tech") {
        return jsonResponse(
          200,
          makeTrendingPayload([makeTopic("Open Silicon", "Tech", 71, [techArt])], {
            window: "24h",
            category: "Tech",
            limit: Number(lim ?? 8),
          })
        );
      }

      return jsonResponse(
        200,
        makeTrendingPayload([
          makeTopic("Federal Reserve", "Finance", 66, [finArt]),
          makeTopic("Open Silicon", "Tech", 71, [techArt]),
        ])
      );
    });

    render(
      <TrendingView
        isAuthenticated={false}
        bookmarkedIds={new Set()}
        summaries={{}}
        onOpenArticle={() => {}}
        onToggleBookmark={() => {}}
        onSummarize={async () => {}}
      />
    );

    expect(await screen.findByText("Momentum 71")).toBeInTheDocument();

    // Switch to 7d -> renders calm 7-day coverage disclosure
    fireEvent.click(screen.getByText("Last 7 days").closest("button")!);
    expect(
      await screen.findByText(/7-day window coverage note:/i)
    ).toBeInTheDocument();
    expect(screen.getByText(/observed span: ~25h/i)).toBeInTheDocument();

    // Switch back to 24h & filter to Tech
    fireEvent.click(screen.getByText("Last 24 hours").closest("button")!);
    fireEvent.click(screen.getByText("Tech", { selector: "button" }));

    await waitFor(() => {
      const urls = fetchSpy.mock.calls.map(([u]) => String(u));
      expect(
        urls.some((u) => u.includes("window=24h") && u.includes("category=Tech"))
      ).toBe(true);
    });

    // Change bounded result limit dropdown
    fireEvent.change(
      screen.getByLabelText(/maximum trending topics to display/i),
      { target: { value: "12" } }
    );
    await waitFor(() => {
      const urls = fetchSpy.mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.includes("limit=12"))).toBe(true);
    });
  });

  it("handles empty responses, API failures with retry recovery, and keeps incomplete topic payloads safe", async () => {
    let attempt = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      attempt += 1;
      if (attempt === 1) {
        return jsonResponse(503, {
          detail: "Upstream internal key/provider trace should never show",
        });
      }
      if (attempt === 2) {
        // Incomplete/malformed topic mixed with a valid topic lacking representativeArticle
        return jsonResponse(
          200,
          makeTrendingPayload([
            // Malformed entry should be safely ignored
            { topic: "" } as unknown as TrendingTopic,
            // Valid entry without representativeArticle & NaN score fallback
            makeTopic("Quantum Optics", "Tech", Number.NaN, [], {
              representativeArticle: null,
              sampleArticles: [],
              articleCount: 2,
              distinctSourceCount: 2,
            }),
          ])
        );
      }
      return jsonResponse(200, makeTrendingPayload([]));
    });

    render(
      <TrendingView
        isAuthenticated={false}
        bookmarkedIds={new Set()}
        summaries={{}}
        onOpenArticle={() => {}}
        onToggleBookmark={() => {}}
        onSummarize={async () => {}}
      />
    );

    // Attempt 1 -> 503 safe error + Try again button without technical leak
    expect(
      await screen.findByText(/trending topics are temporarily unavailable/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/internal key/i)).not.toBeInTheDocument();

    // Retry -> attempt 2 renders incomplete topic gracefully without crashing
    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(
      await screen.findByRole("heading", { name: "Quantum Optics", level: 3 })
    ).toBeInTheDocument();
    expect(screen.getByText("Momentum 0")).toBeInTheDocument();
    expect(
      screen.getByText(/representative article preview unavailable/i)
    ).toBeInTheDocument();
    expect(
      screen.getByText(/no representative articles are available for this topic right now/i)
    ).toBeInTheDocument();

    // Refresh -> attempt 3 renders empty state
    fireEvent.click(screen.getByRole("button", { name: /refresh/i }));
    expect(
      await screen.findByText(/no trending topics found right now/i)
    ).toBeInTheDocument();
  });

  it("handles invalid response structure safely and prevents stale responses across rapid filter changes", async () => {
    let resolve24h!: (res: Response) => void;
    let callIdx = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      callIdx += 1;
      const url = String(input);
      if (url.includes("category=Sports")) {
        // Malformed non-array topics on Sports switch
        return jsonResponse(200, { unexpected: true });
      }
      if (callIdx === 1 && url.includes("window=24h")) {
        return await new Promise<Response>((resolve) => {
          resolve24h = resolve;
        });
      }
      if (url.includes("window=7d")) {
        return jsonResponse(
          200,
          makeTrendingPayload(
            [
              makeTopic("Clean Grid", "Tech", 82, [
                makeArticle("cg-1", "Grid upgrades finish", "Tech", "GridWire"),
              ]),
            ],
            { window: "7d" }
          )
        );
      }
      return jsonResponse(200, { unexpected: true });
    });

    render(
      <TrendingView
        isAuthenticated={false}
        bookmarkedIds={new Set()}
        summaries={{}}
        onOpenArticle={() => {}}
        onToggleBookmark={() => {}}
        onSummarize={async () => {}}
      />
    );

    expect(
      screen.getByRole("status", { name: /loading trending topics/i })
    ).toHaveAttribute("aria-busy", "true");

    // Rapidly switch to 7d before delayed 24h finishes
    fireEvent.click(screen.getByRole("button", { name: /last 7 days/i }));
    expect(
      await screen.findByRole("heading", { name: "Clean Grid", level: 3 })
    ).toBeInTheDocument();

    // Late resolution for stale 24h must NOT overwrite active 7d view
    resolve24h(
      jsonResponse(
        200,
        makeTrendingPayload([
          makeTopic("Stale Old Topic", "Tech", 55, [
            makeArticle("st-1", "Old topic headline", "Tech", "OldWire"),
          ]),
        ])
      )
    );

    await waitFor(() => {
      expect(
        screen.getByRole("heading", { name: "Clean Grid", level: 3 })
      ).toBeInTheDocument();
      expect(screen.queryByText("Stale Old Topic")).not.toBeInTheDocument();
    });

    // Switch to Sports where backend sends invalid payload -> safe error without crash
    fireEvent.click(screen.getByRole("button", { name: /^sports$/i }));
    expect(
      await screen.findByText(/trending topics are temporarily unavailable/i)
    ).toBeInTheDocument();
  });
});
