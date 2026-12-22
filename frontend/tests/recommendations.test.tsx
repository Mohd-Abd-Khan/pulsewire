import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import {
  RecommendationsView,
  clearRecommendationsCache,
} from "../src/components/RecommendationsView";
import { AuthProvider } from "../src/context/AuthContext";
import type { PublicUser } from "../src/types/auth";
import type {
  Article,
  PersonalizedRecommendationsResponse,
  RecommendedArticleItem,
} from "../src/types/news";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function makeArticle(
  id: string,
  title: string,
  category = "Tech",
  source = "TechLedger"
): Article {
  return {
    id,
    title,
    description: `${title} summary`,
    content: `${title} complete article body.`,
    imageUrl: `https://example.com/images/${id}.jpg`,
    source,
    author: "Staff",
    publishedAt: "2026-12-22T10:00:00Z",
    category,
    url: `https://example.com/${id}`,
    hasFullContent: false,
  };
}

function makeRecPayload(
  items: RecommendedArticleItem[],
  overrides: Partial<PersonalizedRecommendationsResponse> = {}
): PersonalizedRecommendationsResponse {
  return {
    recommendations: items,
    totalResults: items.length,
    limit: 10,
    mode: "personalized",
    excludedCount: 2,
    candidatesEvaluated: 14,
    generatedAt: "2026-12-22T14:00:00Z",
    weights: {
      explicitPreferences: 0.4,
      bookmarkAffinity: 0.3,
      historyAffinity: 0.2,
      recency: 0.1,
    },
    ...overrides,
  };
}

const sampleUser: PublicUser = {
  id: "user-rec-01",
  email: "aarav@example.com",
  name: "Aarav",
  avatarUrl: null,
  authProviders: ["local"],
  isEmailVerified: true,
  preferences: {
    preferredCategories: ["Tech", "Finance"],
    defaultCategory: "Tech",
    preferredTopics: ["semiconductors"],
    theme: "system",
    summaryLength: "medium",
  },
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
};

describe("Phase 6 Personalized Recommendations Frontend Integration", () => {
  beforeEach(() => {
    clearRecommendationsCache();
    vi.restoreAllMocks();
    window.history.replaceState(null, "", "/");
  });

  it("blocks anonymous users from For You, avoids recommendation fetches on public Discover, and redirects to sign in", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "Anonymous" });
      }
      if (url === "/api/health") {
        return jsonResponse(200, { status: "ok", database: { status: "connected" } });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: [makeArticle("pub-1", "Public Cloud Story")],
          page: 1,
          limit: 9,
          totalResults: 1,
          hasMore: false,
          category: "Tech",
          provider: "combined",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    render(
      <AuthProvider>
        <App />
      </AuthProvider>
    );

    expect(await screen.findByText("Public Cloud Story")).toBeInTheDocument();
    // Unrelated public Discover visit must NEVER trigger /api/news/recommendations
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes("/api/news/recommendations"))
    ).toBe(false);

    fireEvent.click(screen.getByText("For You").closest("button")!);

    expect(
      await screen.findByText(/sign in to access your personalized for you feed/i)
    ).toBeInTheDocument();
    expect(window.location.pathname).toBe("/login");
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes("/api/news/recommendations"))
    ).toBe(false);
  });

  it("renders authenticated For You recommendations with explanations, Reading Mode history, and bookmark actions", async () => {
    const recArt = makeArticle("rec-1", "RISC-V AI Accelerators Enter Production", "Tech", "SiliconWire");
    const recPayload = makeRecPayload([
      {
        article: recArt,
        score: 88.4,
        explanation: "Similar to topics in your saved articles (semiconductors).",
        matchedSignals: ["bookmark_topic", "preferred_category"],
      },
    ]);

    const historyPosted: string[] = [];
    const bookmarkedPosts: string[] = [];

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-rec-1", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, { status: "ok", database: { status: "connected" } });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: [makeArticle("feed-1", "Daily Cloud Headline")],
          page: 1,
          limit: 9,
          totalResults: 1,
          hasMore: false,
          category: "Tech",
          provider: "combined",
        });
      }
      if (url === "/api/bookmarks" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, { bookmarks: [], count: 0 });
      }
      if (url === "/api/bookmarks" && init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}")) as { articleId: string };
        bookmarkedPosts.push(body.articleId);
        return jsonResponse(200, {
          message: "Saved to bookmarks.",
          alreadyExists: false,
          bookmark: {
            userId: sampleUser.id,
            articleId: body.articleId,
            savedAt: "2026-12-22T14:10:00Z",
            article: recArt,
          },
        });
      }
      if (url === "/api/history" && (!init?.method || init.method === "GET")) {
        return jsonResponse(200, { history: [], count: 0 });
      }
      if (url === "/api/history" && init?.method === "POST") {
        const body = JSON.parse(String(init.body ?? "{}")) as { articleId: string };
        historyPosted.push(body.articleId);
        return jsonResponse(200, {
          message: "Added to reading history.",
          entry: {
            userId: sampleUser.id,
            articleId: body.articleId,
            viewedAt: "2026-12-22T14:11:00Z",
            article: recArt,
          },
        });
      }
      if (url.startsWith("/api/news/recommendations?")) {
        return jsonResponse(200, recPayload);
      }
      if (url.includes("/related?")) {
        return jsonResponse(200, {
          articleId: recArt.id,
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

    expect(await screen.findByText("Daily Cloud Headline")).toBeInTheDocument();

    fireEvent.click(screen.getByText("For You").closest("button")!);

    expect(await screen.findByText("Personalized")).toBeInTheDocument();
    expect(window.location.pathname).toBe("/for-you");
    expect(
      screen.getByText("Similar to topics in your saved articles (semiconductors).")
    ).toBeInTheDocument();
    expect(screen.getByText("Score 88")).toBeInTheDocument();
    expect(screen.queryByText("88%")).not.toBeInTheDocument();
    // Never expose internal scoring weights or raw private signals
    expect(screen.queryByText(/bookmark_topic/i)).not.toBeInTheDocument();
    expect(screen.queryByText(/explicitPreferences/i)).not.toBeInTheDocument();

    // Bookmark action works on recommended ArticleCard
    fireEvent.click(screen.getByRole("button", { name: /save bookmark/i }));
    await waitFor(() => {
      expect(bookmarkedPosts).toContain("rec-1");
    });

    // Opening recommended article opens ReadingModal and records reading history
    fireEvent.click(screen.getByText("RISC-V AI Accelerators Enter Production", { selector: "h3" }));
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    await waitFor(() => {
      expect(historyPosted).toContain("rec-1");
    });
    expect(
      fetchSpy.mock.calls.some(([u]) => String(u).includes("/api/news/recommendations?limit=10"))
    ).toBe(true);
  });

  it("represents preferences_fallback, general_fallback, and empty responses truthfully", async () => {
    const finArt = makeArticle("fin-1", "Central Bank Holds Steady Rate", "Finance");
    const genArt = makeArticle("gen-1", "Clean Ocean Grid Reaches Coast", "Global");

    let stage = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      stage += 1;
      if (stage === 1) {
        return jsonResponse(
          200,
          makeRecPayload(
            [
              {
                article: finArt,
                score: 72,
                explanation: "Because you follow Finance.",
                matchedSignals: ["preferred_category", "recency"],
              },
            ],
            { mode: "preferences_fallback", excludedCount: 0 }
          )
        );
      }
      if (stage === 2) {
        return jsonResponse(
          200,
          makeRecPayload(
            [
              {
                article: genArt,
                score: 50,
                explanation: "Recent coverage across PulseWire feeds.",
                matchedSignals: ["recency", "general_fallback"],
              },
            ],
            { mode: "general_fallback", excludedCount: 0 }
          )
        );
      }
      return jsonResponse(200, makeRecPayload([], { mode: "general_fallback", excludedCount: 0 }));
    });

    render(
      <RecommendationsView
        userId="u-fallback"
        isAuthenticated={true}
        bookmarkedIds={new Set()}
        summaries={{}}
        onOpenArticle={() => {}}
        onToggleBookmark={() => {}}
        onSummarize={async () => {}}
        onRequireSignIn={() => {}}
        onGoDiscover={() => {}}
      />
    );

    expect((await screen.findAllByText(/Based on Preferences/i)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Because you follow Finance.")).toBeInTheDocument();

    // Refresh -> general_fallback clearly says not personalized
    fireEvent.click(screen.getByText("Refresh").closest("button")!);
    expect((await screen.findAllByText(/General News Fallback/i)).length).toBeGreaterThanOrEqual(1);
    expect(screen.getByText("Recent coverage across PulseWire feeds.")).toBeInTheDocument();

    // Refresh -> empty list state
    fireEvent.click(screen.getByText("Refresh").closest("button")!);
    expect(
      await screen.findByText(/no recommendations available right now/i)
    ).toBeInTheDocument();
  });

  it("handles 401/403 session expiry, 500/network failures with retry, malformed payloads, and rapid limit cancellation", async () => {
    let callNum = 0;
    let resolveSlowLimit10!: (res: Response) => void;
    const onRequireSignIn = vi.fn();

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      callNum += 1;
      const url = String(input);
      if (callNum === 1 && url.includes("limit=10")) {
        return await new Promise<Response>((resolve) => {
          resolveSlowLimit10 = resolve;
        });
      }
      if (url.includes("limit=15")) {
        return jsonResponse(
          200,
          makeRecPayload([
            // Malformed entry mixed with valid entry missing explanation
            { explanation: "broken" } as unknown as RecommendedArticleItem,
            {
              article: makeArticle("fast-15", "Fast Limit 15 Story"),
              score: Number.NaN,
              explanation: "",
              matchedSignals: [],
            },
          ])
        );
      }
      if (url.includes("limit=20") && callNum === 3) {
        return jsonResponse(500, { detail: "Internal stack trace never shown" });
      }
      if (url.includes("limit=20") && callNum === 4) {
        return jsonResponse(200, { badShape: true });
      }
      if (url.includes("limit=20") && callNum === 5) {
        return jsonResponse(403, { detail: "Access denied" });
      }
      return jsonResponse(200, makeRecPayload([]));
    });

    render(
      <RecommendationsView
        userId="u-err"
        isAuthenticated={true}
        bookmarkedIds={new Set()}
        summaries={{}}
        onOpenArticle={() => {}}
        onToggleBookmark={() => {}}
        onSummarize={async () => {}}
        onRequireSignIn={onRequireSignIn}
        onGoDiscover={() => {}}
      />
    );

    expect(screen.getByRole("status", { name: /loading recommendations/i })).toHaveAttribute(
      "aria-busy",
      "true"
    );

    // Rapidly change limit from 10 to 15 before limit=10 resolves
    const selectEl = screen.getByLabelText(/maximum recommendations to display/i);
    fireEvent.change(selectEl, { target: { value: "15" } });

    expect(await screen.findByText("Fast Limit 15 Story")).toBeInTheDocument();
    expect(screen.getByText("Score 0")).toBeInTheDocument();

    // Stale limit=10 resolves late -> must NOT overwrite limit=15
    resolveSlowLimit10(
      jsonResponse(
        200,
        makeRecPayload([
          {
            article: makeArticle("stale-10", "Stale Limit 10 Story"),
            score: 99,
            explanation: "Stale",
            matchedSignals: [],
          },
        ])
      )
    );
    await waitFor(() => {
      expect(screen.getByText("Fast Limit 15 Story")).toBeInTheDocument();
      expect(screen.queryByText("Stale Limit 10 Story")).not.toBeInTheDocument();
    });

    // Limit=20 -> 500 error (safe non-technical message)
    fireEvent.change(selectEl, { target: { value: "20" } });
    expect(
      await screen.findByText(/recommendations are temporarily unavailable/i)
    ).toBeInTheDocument();
    expect(screen.queryByText(/stack trace/i)).not.toBeInTheDocument();

    // Retry -> malformed non-array recommendations -> handled safely
    fireEvent.click(screen.getByText("Try again"));
    expect(
      await screen.findByText(/recommendations are temporarily unavailable/i)
    ).toBeInTheDocument();

    // Retry -> 403 session expiration prompt + Sign in again callback
    fireEvent.click(screen.getByText("Try again"));
    expect(
      await screen.findByText(/your session has expired/i)
    ).toBeInTheDocument();
    fireEvent.click(screen.getByText("Sign in again"));
    expect(onRequireSignIn).toHaveBeenCalledTimes(1);
  });
});
