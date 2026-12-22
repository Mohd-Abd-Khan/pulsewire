import { useState } from "react";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { ReadingModal } from "../src/components/ReadingModal";
import {
  SimilarNewsSection,
  clearRelatedNewsCache,
} from "../src/components/SimilarNewsSection";
import type { Article, RelatedArticleItem } from "../src/types/news";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const baseArticle: Article = {
  id: "art-main-001",
  title: "Next-Gen Silicon Cuts Data Center Power Draw",
  description: "Chipmakers unveil denser interconnect fabrics.",
  content: "Full technical breakdown of the next-gen data center accelerator.",
  imageUrl: "https://example.com/images/main.jpg",
  source: "TechLedger",
  author: "A. Reporter",
  publishedAt: "2026-12-05T10:00:00Z",
  category: "Tech",
  url: "https://example.com/tech/next-gen-silicon",
  hasFullContent: true,
};

function makeRelatedItem(index: number, overrides: Partial<Article> = {}): RelatedArticleItem {
  const relatedArticle: Article = {
    id: `art-rel-${index}`,
    title: `Related Hardware Story ${index}`,
    description: `Summary for related hardware story ${index}`,
    content: `Detailed text for related story ${index}`,
    imageUrl: `https://example.com/images/rel-${index}.jpg`,
    source: `WireSource ${index}`,
    author: "Staff",
    publishedAt: "2026-12-05T09:00:00Z",
    category: "Tech",
    url: `https://example.com/tech/related-${index}`,
    hasFullContent: false,
    ...overrides,
  };
  return {
    article: relatedArticle,
    similarityScore: 0.9 - index * 0.05,
    matchedSnippet: relatedArticle.description,
  };
}

describe("SimilarNewsSection & ReadingModal integration", () => {
  beforeEach(() => {
    clearRelatedNewsCache();
    vi.restoreAllMocks();
  });

  it("renders loading skeletons then up to 5 related articles with metadata and image fallback", async () => {
    let resolveFetch!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(
      () =>
        new Promise<Response>((resolve) => {
          resolveFetch = resolve;
        })
    );

    const onSelect = vi.fn();
    render(
      <SimilarNewsSection articleId={baseArticle.id} onSelectArticle={onSelect} />
    );

    expect(screen.getByRole("status", { name: /loading similar news/i })).toHaveAttribute(
      "aria-busy",
      "true"
    );

    // Return 6 items to confirm client bounds UI display cleanly to 5.
    const sixItems = [1, 2, 3, 4, 5, 6].map((n) =>
      makeRelatedItem(n, n === 2 ? { imageUrl: null } : {})
    );

    resolveFetch(
      jsonResponse(200, {
        articleId: baseArticle.id,
        relatedArticles: sixItems,
        totalResults: 6,
        minSimilarityApplied: 0.25,
        embeddingReused: true,
      })
    );

    expect(await screen.findByText("Related Hardware Story 1")).toBeInTheDocument();
    expect(screen.getByText("Related Hardware Story 5")).toBeInTheDocument();
    expect(screen.queryByText("Related Hardware Story 6")).not.toBeInTheDocument();

    expect(screen.getByText("WireSource 1")).toBeInTheDocument();
    expect(screen.getByText("85% match")).toBeInTheDocument();

    const firstImg = screen.getByAltText("Related Hardware Story 1");
    expect(firstImg).toHaveAttribute("src", "https://example.com/images/rel-1.jpg");
    // Simulate image load error -> falls back cleanly without breaking card.
    fireEvent.error(firstImg);
    await waitFor(() => {
      expect(screen.queryByAltText("Related Hardware Story 1")).not.toBeInTheDocument();
    });

    fireEvent.click(
      screen.getByRole("button", { name: /related hardware story 1/i })
    );
    expect(onSelect).toHaveBeenCalledTimes(1);
    expect(onSelect.mock.calls[0][0].id).toBe("art-rel-1");
    expect(fetchSpy).toHaveBeenCalledWith(
      `/api/news/${baseArticle.id}/related?limit=5`,
      expect.objectContaining({ signal: expect.any(AbortSignal) })
    );
  });

  it("renders an empty state when no related articles are returned", async () => {
    vi.spyOn(globalThis, "fetch").mockResolvedValue(
      jsonResponse(200, {
        articleId: baseArticle.id,
        relatedArticles: [],
        totalResults: 0,
        minSimilarityApplied: 0.25,
        embeddingReused: false,
      })
    );

    render(<SimilarNewsSection articleId={baseArticle.id} />);

    expect(
      await screen.findByText(/no closely related articles found for this story/i)
    ).toBeInTheDocument();
  });

  it("handles API failure gracefully with retry recovery and without leaking backend internals", async () => {
    let calls = 0;
    vi.spyOn(globalThis, "fetch").mockImplementation(async () => {
      calls += 1;
      if (calls === 1) {
        return jsonResponse(503, {
          detail: "Internal ChromaDB exception on host 10.0.0.4",
        });
      }
      return jsonResponse(200, {
        articleId: baseArticle.id,
        relatedArticles: [makeRelatedItem(1)],
        totalResults: 1,
        minSimilarityApplied: 0.25,
        embeddingReused: true,
      });
    });

    render(<SimilarNewsSection articleId={baseArticle.id} />);

    expect(
      await screen.findByText("Similar coverage is temporarily unavailable.")
    ).toBeInTheDocument();
    expect(screen.queryByText(/chromadb/i)).not.toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /try again/i }));
    expect(await screen.findByText("Related Hardware Story 1")).toBeInTheDocument();
    expect(calls).toBe(2);
  });

  it("rejects missing or invalid article IDs safely without calling the backend", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");

    const { rerender } = render(<SimilarNewsSection articleId="" />);
    expect(
      await screen.findByText(/related coverage is unavailable for this article identifier/i)
    ).toBeInTheDocument();

    rerender(<SimilarNewsSection articleId="bad id with spaces" />);
    expect(
      await screen.findByText(/related coverage is unavailable for this article identifier/i)
    ).toBeInTheDocument();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it("prevents stale responses when switching articles rapidly and reuses cache on revisit", async () => {
    let resolveArticleA!: (res: Response) => void;
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/art-a/related")) {
        return await new Promise<Response>((resolve) => {
          resolveArticleA = resolve;
        });
      }
      return jsonResponse(200, {
        articleId: "art-b",
        relatedArticles: [makeRelatedItem(2, { title: "Article B Related Story" })],
        totalResults: 1,
        minSimilarityApplied: 0.25,
        embeddingReused: true,
      });
    });

    const { rerender } = render(<SimilarNewsSection articleId="art-a" />);
    expect(screen.getByRole("status", { name: /loading similar news/i })).toBeInTheDocument();

    // Switch quickly to art-b before art-a finishes.
    rerender(<SimilarNewsSection articleId="art-b" />);
    expect(await screen.findByText("Article B Related Story")).toBeInTheDocument();

    // Late resolution for art-a must not overwrite art-b.
    resolveArticleA(
      jsonResponse(200, {
        articleId: "art-a",
        relatedArticles: [makeRelatedItem(1, { title: "Stale Article A Story" })],
        totalResults: 1,
        minSimilarityApplied: 0.25,
        embeddingReused: true,
      })
    );

    await waitFor(() => {
      expect(screen.getByText("Article B Related Story")).toBeInTheDocument();
      expect(screen.queryByText("Stale Article A Story")).not.toBeInTheDocument();
    });

    // Switch away to an invalid ID and back to cached art-b -> should not trigger another fetch for art-b.
    const callsAfterB = fetchSpy.mock.calls.length;
    rerender(<SimilarNewsSection articleId="" />);
    rerender(<SimilarNewsSection articleId="art-b" />);
    expect(await screen.findByText("Article B Related Story")).toBeInTheDocument();
    expect(fetchSpy.mock.calls.length).toBe(callsAfterB);
  });

  it("navigates between articles inside ReadingModal when clicking a Similar News card and keeps reader intact on error", async () => {
    const relatedTarget = makeRelatedItem(9, {
      id: "art-next-9",
      title: "Photonic Interconnects Reach Production",
      source: "CircuitDaily",
    });

    vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes("/art-main-001/related")) {
        return jsonResponse(200, {
          articleId: "art-main-001",
          relatedArticles: [relatedTarget],
          totalResults: 1,
          minSimilarityApplied: 0.25,
          embeddingReused: true,
        });
      }
      if (url.includes("/art-next-9/related")) {
        return jsonResponse(503, { detail: "Backend temporary outage" });
      }
      throw new Error(`Unexpected fetch: ${url}`);
    });

    function ReadingHarness() {
      const [active, setActive] = useState<Article | null>(baseArticle);
      return (
        <ReadingModal
          article={active}
          isBookmarked={false}
          isInHistory={false}
          isAuthenticated={false}
          onClose={() => setActive(null)}
          onToggleBookmark={() => {}}
          onAddToHistory={() => {}}
          onSelectArticle={(next) => setActive(next)}
        />
      );
    }

    render(<ReadingHarness />);

    expect(
      await screen.findByText("Photonic Interconnects Reach Production")
    ).toBeInTheDocument();

    fireEvent.click(
      screen.getByRole("button", { name: /photonic interconnects reach production/i })
    );

    expect(
      await screen.findByRole("heading", {
        level: 1,
        name: "Photonic Interconnects Reach Production",
      })
    ).toBeInTheDocument();
    expect(
      await screen.findByText("Similar coverage is temporarily unavailable.")
    ).toBeInTheDocument();
  });
});
