import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { AuthProvider } from "../src/context/AuthContext";
import type { PublicUser } from "../src/types/auth";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleUser: PublicUser = {
  id: "user-ai-01",
  email: "researcher@example.com",
  name: "Research User",
  avatarUrl: null,
  authProviders: ["local"],
  isEmailVerified: true,
  preferences: {
    preferredCategories: ["Tech", "Finance"],
    defaultCategory: "Tech",
    preferredTopics: ["ai", "semiconductors"],
    theme: "system",
    summaryLength: "detailed",
  },
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
};

const sampleArticles = [
  {
    id: "art-ai-chip-1",
    title: "AI Chips Cut Cloud Inference Energy by 40%",
    description: "Engineers demonstrated a 40% reduction in watts per token.",
    content: "Benchmark testing confirmed 40% lower server power draw.",
    imageUrl: null,
    source: "TechLedger",
    author: "Staff",
    publishedAt: "2026-12-05T11:00:00Z",
    category: "Tech",
    url: "https://example.com/tech/ai-chips",
    hasFullContent: false,
  },
];

function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

describe("PulseWire Module 4 Frontend AI + RAG Integration", () => {
  it("supports Ask the Article grounded Q&A, citations, duplicate prevention, insufficient evidence, and error retry", async () => {
    window.history.replaceState(null, "", "/");
    let askAttempt = 0;
    let resolveDelayedAsk: ((value: Response) => void) | null = null;

    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-ai-1", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, { status: "ok", database: { status: "connected" } });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: sampleArticles,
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
        return jsonResponse(200, {
          message: "Added to reading history.",
          entry: {
            userId: sampleUser.id,
            articleId: sampleArticles[0].id,
            viewedAt: "2026-12-05T12:00:00Z",
            article: sampleArticles[0],
          },
        });
      }
      if (url === "/api/ai/ask-article") {
        askAttempt += 1;
        if (askAttempt === 1) {
          return jsonResponse(503, { detail: "AI service temporarily unreachable." });
        }
        if (askAttempt === 2) {
          return await new Promise<Response>((resolve) => {
            resolveDelayedAsk = resolve;
          });
        }
        return jsonResponse(200, {
          articleId: sampleArticles[0].id,
          question: "What is CEO salary?",
          answer: "The provided article text does not contain enough information.",
          grounded: true,
          insufficientEvidence: true,
          mode: "gemini-direct",
          retrievalMode: "direct-context",
          citations: [
            {
              articleId: sampleArticles[0].id,
              title: sampleArticles[0].title,
              source: sampleArticles[0].source,
              url: sampleArticles[0].url,
              publishedAt: sampleArticles[0].publishedAt,
              category: "Tech",
            },
          ],
          hasFullContent: false,
          disclaimer: "Grounded by Gemini.",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    fireEvent.click(await screen.findByText("AI Chips Cut Cloud Inference Energy by 40%"));
    expect(await screen.findByText(/ask this article/i)).toBeInTheDocument();

    // Attempt 1 -> 503 error + Retry button
    const inputEl = screen.getByPlaceholderText(/ask about this story/i);
    fireEvent.change(inputEl, { target: { value: "How much energy is saved?" } });
    fireEvent.click(screen.getByRole("button", { name: /send question/i }));

    expect(
      await screen.findByText("AI service temporarily unreachable.")
    ).toBeInTheDocument();

    // Retry succeeds with loading state & duplicate submit blocked while in-flight
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));
    expect(await screen.findByText(/analyzing article with gemini/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /send question/i })).toBeDisabled();

    resolveDelayedAsk!(
      jsonResponse(200, {
        articleId: sampleArticles[0].id,
        question: "How much energy is saved?",
        answer: "The chip reduces cloud inference energy by 40%.",
        grounded: true,
        insufficientEvidence: false,
        mode: "gemini-direct",
        retrievalMode: "direct-context",
        citations: [
          {
            articleId: sampleArticles[0].id,
            title: sampleArticles[0].title,
            source: sampleArticles[0].source,
            url: sampleArticles[0].url,
            publishedAt: sampleArticles[0].publishedAt,
            category: "Tech",
          },
        ],
        hasFullContent: false,
        disclaimer: "Grounded by Gemini.",
      })
    );

    expect(
      await screen.findByText("The chip reduces cloud inference energy by 40%.")
    ).toBeInTheDocument();
    const citationLinks = screen.getAllByRole("link", {
      name: /ai chips cut cloud inference energy by 40%/i,
    });
    expect(
      citationLinks.some(
        (el) => el.getAttribute("href") === "https://example.com/tech/ai-chips"
      )
    ).toBe(true);

    // Insufficient-evidence response renders explicit badge
    fireEvent.change(screen.getByPlaceholderText(/ask about this story/i), {
      target: { value: "What is CEO salary?" },
    });
    fireEvent.click(screen.getByRole("button", { name: /send question/i }));
    expect(
      await screen.findByText(/insufficient evidence in available text/i)
    ).toBeInTheDocument();
    expect(fetchSpy).toHaveBeenCalled();
  });

  it("supports Discover News multi-article RAG citations, insufficient evidence, retry, and Summarization length + fallback badges", async () => {
    window.history.replaceState(null, "", "/");
    let discoverCalls = 0;

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-ai-2", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, { status: "ok", database: { status: "connected" } });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: sampleArticles,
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
      if (url === "/api/history") {
        return jsonResponse(200, { history: [], count: 0 });
      }
      if (url === "/api/ai/discover") {
        discoverCalls += 1;
        const body = JSON.parse(String(init?.body ?? "{}"));
        if (discoverCalls === 1) {
          return jsonResponse(504, { detail: "AI discovery timed out." });
        }
        return jsonResponse(200, {
          query: body.query,
          answer: "AI accelerator chips reduced cloud power draw by 40% [TechLedger].",
          explanation: "AI accelerator chips reduced cloud power draw by 40% [TechLedger].",
          interpretedCategory: "Tech",
          extractedKeywords: ["ai", "chips"],
          searchQueryUsed: "ai chips",
          articles: sampleArticles,
          citations: [
            {
              articleId: sampleArticles[0].id,
              title: sampleArticles[0].title,
              source: sampleArticles[0].source,
              url: sampleArticles[0].url,
              publishedAt: sampleArticles[0].publishedAt,
              category: "Tech",
            },
          ],
          insufficientEvidence: false,
          totalResults: 1,
          provider: "gemini-rag",
          mode: "gemini-rag",
        });
      }
      if (url === "/api/ai/summarize") {
        const body = JSON.parse(String(init?.body ?? "{}"));
        expect(body.summaryLength).toBe("detailed");
        return jsonResponse(200, {
          articleId: sampleArticles[0].id,
          bullets: [
            "40% lower server inference energy verified.",
            "HBM stacks improve throughput.",
            "Pilot clusters deploy in Q3.",
            "Preview text from TechLedger feed.",
          ],
          summary: "Efficiency breakthrough verified.",
          summaryLength: "detailed",
          mode: "extractive-fallback",
          isFallback: true,
          hasFullContent: false,
          disclaimer: "Extractive fallback used strictly from article text.",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    expect(
      await screen.findByText("AI Chips Cut Cloud Inference Energy by 40%")
    ).toBeInTheDocument();

    // Summarize sends user's saved summaryLength ("detailed") and displays Extractive Fallback badge
    fireEvent.click(screen.getByRole("button", { name: /^summarize$/i }));
    expect(await screen.findByText("Detailed Summary")).toBeInTheDocument();
    expect(screen.getByText("Extractive Fallback")).toBeInTheDocument();
    expect(screen.getByText("40% lower server inference energy verified.")).toBeInTheDocument();

    // Discover timeout -> Retry -> RAG answer + clickable citation link
    const discInput = screen.getByPlaceholderText(/find recent artificial intelligence/i);
    fireEvent.change(discInput, { target: { value: "AI chip efficiency news" } });
    fireEvent.click(
      discInput
        .closest("form")!
        .querySelector('button[type="submit"]') as HTMLButtonElement
    );

    expect(await screen.findByText("AI discovery timed out.")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: /retry/i }));

    expect(
      await screen.findByText(/AI accelerator chips reduced cloud power draw by 40%/i)
    ).toBeInTheDocument();
    const discCitation = await screen.findByRole("link", {
      name: /AI Chips Cut Cloud Inference Energy by 40% · TechLedger/i,
    });
    expect(discCitation).toHaveAttribute(
      "href",
      "https://example.com/tech/ai-chips"
    );

    await waitFor(() => {
      expect(discoverCalls).toBe(2);
    });
  });

  it("renders aligned newsProvider and aiService readiness badges cleanly without blocking public news browsing", async () => {
    window.history.replaceState(null, "", "/");

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "Anonymous" });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected", database: "news_aggregator" },
          newsProvider: { status: "configured", provider: "combined" },
          aiService: { status: "unavailable", configured: true, reachable: false },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: sampleArticles,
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

    renderApp();

    expect(
      await screen.findByText("AI Chips Cut Cloud Inference Energy by 40%")
    ).toBeInTheDocument();
    expect(screen.getByText("Feed: COMBINED")).toBeInTheDocument();
    expect(screen.getByText("MongoDB Connected")).toBeInTheDocument();
    expect(screen.getByText("AI Offline")).toBeInTheDocument();
  });
});
