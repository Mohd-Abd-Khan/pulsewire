import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import App from "../src/App";
import { AuthProvider } from "../src/context/AuthContext";
import type { PublicUser } from "../src/types/auth";
import { THEME_STORAGE_KEY } from "../src/utils/theme";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleUser: PublicUser = {
  id: "user-ui-01",
  email: "editor@example.com",
  name: "Elena Vance-Worthington III",
  avatarUrl: null,
  authProviders: ["local"],
  isEmailVerified: true,
  preferences: {
    preferredCategories: ["Tech", "Finance"],
    defaultCategory: "Tech",
    preferredTopics: ["ai"],
    theme: "light",
    summaryLength: "medium",
  },
  createdAt: "2026-12-05T10:00:00.000Z",
  updatedAt: "2026-12-05T10:00:00.000Z",
};

const sampleArticles = Array.from({ length: 6 }).map((_, idx) => ({
  id: `art-ui-${idx + 1}`,
  title: `Editorial Wire Story ${idx + 1}`,
  description: `Detailed summary for editorial wire story ${idx + 1}.`,
  content: `Full article body for story ${idx + 1}.`,
  imageUrl: null,
  source: `DeskSource ${idx + 1}`,
  author: "Editorial Staff",
  publishedAt: "2026-12-05T11:00:00Z",
  category: "Tech",
  url: `https://example.com/story-${idx + 1}`,
  hasFullContent: false,
}));

function renderApp() {
  return render(
    <AuthProvider>
      <App />
    </AuthProvider>
  );
}

describe("PulseWire Editorial Redesign Shell, Sidebar, Theme & Ask PulseWire", () => {
  beforeEach(() => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 1280,
    });
  });

  it("renders redesigned navbar, collapsible sidebar accordions, compact Ask PulseWire, and editorial news hierarchy", async () => {
    const discoverCalls: string[] = [];

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(200, { accessToken: "jwt-ui-1", expiresIn: 900 });
      }
      if (url === "/api/auth/me") {
        return jsonResponse(200, { user: sampleUser });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
          newsProvider: { status: "configured", provider: "combined" },
          aiService: { status: "ok", configured: true, reachable: true },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: sampleArticles,
          page: 1,
          limit: 9,
          totalResults: 6,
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
        const body = JSON.parse(String(init?.body ?? "{}"));
        discoverCalls.push(body.query);
        return jsonResponse(200, {
          query: body.query,
          answer: "Grounded synthesis for Markets.",
          explanation: "Grounded synthesis for Markets.",
          interpretedCategory: "Finance",
          extractedKeywords: ["markets"],
          searchQueryUsed: "markets",
          articles: [sampleArticles[0]],
          citations: [],
          insufficientEvidence: false,
          totalResults: 1,
          provider: "gemini-rag",
          mode: "gemini-rag",
        });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    renderApp();

    // 1. Editorial feed structure (Lead Story + Top Stories + Latest Reporting)
    expect(await screen.findByText("Lead Story")).toBeInTheDocument();
    expect(screen.getByText("Top Stories")).toBeInTheDocument();
    expect(screen.getByText("Latest Tech Reporting")).toBeInTheDocument();

    // 2. Ask PulseWire refinement removes technical jargon and keeps suggested chips functional
    expect(screen.getByRole("heading", { name: "Ask PulseWire" })).toBeInTheDocument();
    expect(
      screen.getByPlaceholderText("Ask anything about today's news...")
    ).toBeInTheDocument();
    expect(
      screen.queryByText(/AI Research Assistant · RAG Pipeline/i)
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Gemini RAG retrieves relevant stories/i)
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Markets" }));
    expect(
      await screen.findByText("Grounded synthesis for Markets.")
    ).toBeInTheDocument();
    expect(discoverCalls).toEqual(["Markets"]);

    // 3. Two independent accordions expanded by default, independently toggleable
    const exploreToggle = screen.getByRole("button", { name: /explore/i });
    const desksToggle = screen.getByRole("button", { name: /news desks/i });
    expect(exploreToggle).toHaveAttribute("aria-expanded", "true");
    expect(desksToggle).toHaveAttribute("aria-expanded", "true");

    fireEvent.click(desksToggle);
    expect(desksToggle).toHaveAttribute("aria-expanded", "false");
    expect(exploreToggle).toHaveAttribute("aria-expanded", "true");

    // 4. Desktop sidebar collapse toggles width and displays tooltips on collapsed state
    const sidebar = document.getElementById("pulsewire-sidebar")!;
    expect(sidebar.className).toContain("lg:w-[252px]");
    expect(screen.getByText("Feed: COMBINED")).toBeInTheDocument();
    expect(screen.getByText("MongoDB Connected")).toBeInTheDocument();
    expect(screen.getByText("AI Ready")).toBeInTheDocument();

    const sidebarToggle = screen.getByRole("button", {
      name: /toggle navigation sidebar/i,
    });
    fireEvent.click(sidebarToggle);
    expect(sidebar.className).toContain("lg:w-[68px]");
    expect(screen.getByRole("tooltip", { name: "Discover" })).toBeInTheDocument();

    // 5. Navbar displays truncated user name + Light/Dark theme toggle persists to localStorage
    expect(screen.getByText(sampleUser.name)).toBeInTheDocument();
    const themeToggle = screen.getByRole("button", {
      name: /switch to dark mode/i,
    });
    fireEvent.click(themeToggle);

    await waitFor(() => {
      expect(document.documentElement.classList.contains("dark")).toBe(true);
      expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark");
    });
  });

  it("supports mobile slide-out drawer open, navigation auto-close, and Escape dismissal", async () => {
    Object.defineProperty(window, "innerWidth", {
      writable: true,
      configurable: true,
      value: 390,
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url === "/api/auth/refresh") {
        return jsonResponse(401, { detail: "Anonymous" });
      }
      if (url === "/api/health") {
        return jsonResponse(200, {
          status: "ok",
          database: { status: "connected" },
        });
      }
      if (url.startsWith("/api/news?")) {
        return jsonResponse(200, {
          articles: [sampleArticles[0]],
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
    expect(await screen.findByText("Editorial Wire Story 1")).toBeInTheDocument();

    const sidebar = document.getElementById("pulsewire-sidebar")!;
    expect(sidebar.className).toContain("-translate-x-full");

    // Open mobile drawer
    fireEvent.click(
      screen.getByRole("button", { name: /toggle navigation sidebar/i })
    );
    expect(sidebar.className).toContain("translate-x-0");

    // Escape closes mobile drawer
    fireEvent.keyDown(window, { key: "Escape" });
    expect(sidebar.className).toContain("-translate-x-full");

    // Open again and click a desk -> closes drawer automatically
    fireEvent.click(
      screen.getByRole("button", { name: /toggle navigation sidebar/i })
    );
    expect(sidebar.className).toContain("translate-x-0");

    fireEvent.click(screen.getByRole("button", { name: "Finance" }));
    expect(sidebar.className).toContain("-translate-x-full");
    expect(
      await screen.findByRole("heading", { name: "Finance Headlines" })
    ).toBeInTheDocument();
  });
});
