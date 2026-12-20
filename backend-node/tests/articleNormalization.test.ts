import crypto from "crypto";
import {
  buildArticleId,
  cleanArticleContent,
  deduplicateArticles,
  normalizeCategory,
  normalizeGNewsArticle,
  normalizeNewsApiArticle,
  normalizePublishedTimestamp,
  sortArticlesNewestFirst,
} from "../src/utils/articleNormalization";

describe("Article Normalization, Stable IDs & Deduplication", () => {
  it("maps valid category names and legacy aliases consistently and rejects invalid categories", () => {
    expect(normalizeCategory("Tech")).toBe("Tech");
    expect(normalizeCategory(" technology ")).toBe("Tech");
    expect(normalizeCategory("Finance")).toBe("Finance");
    expect(normalizeCategory("business")).toBe("Finance");
    expect(normalizeCategory("Global")).toBe("Global");
    expect(normalizeCategory("world")).toBe("Global");
    expect(normalizeCategory("general")).toBe("Global");
    expect(normalizeCategory("Sports")).toBe("Sports");
    expect(normalizeCategory("sport")).toBe("Sports");

    expect(() => normalizeCategory("UnknownTopic")).toThrow(
      /Invalid category/
    );
  });

  it("generates deterministic sha256(url.trim().toLowerCase())[:16] article IDs", () => {
    const rawUrl = "  HTTPS://Example.COM/News/AI-Chips  ";
    const expectedId = crypto
      .createHash("sha256")
      .update("https://example.com/news/ai-chips", "utf8")
      .digest("hex")
      .slice(0, 16);

    expect(buildArticleId(rawUrl)).toBe(expectedId);
    expect(buildArticleId("https://example.com/news/ai-chips")).toBe(expectedId);
  });

  it("strips GNews truncation markers, computes hasFullContent accurately, and normalizes timestamps & image URLs", () => {
    const truncated = cleanArticleContent(
      `${"A".repeat(300)} [+1420 chars]`
    );
    expect(truncated.content).toBe("A".repeat(300));
    expect(truncated.hasFullContent).toBe(false);

    const full = cleanArticleContent("B".repeat(261));
    expect(full.hasFullContent).toBe(true);

    const short = cleanArticleContent("Short paragraph");
    expect(short.hasFullContent).toBe(false);

    const fixedNow = new Date("2026-12-05T12:00:00.500Z");
    expect(normalizePublishedTimestamp("2026-12-01T10:30:00.000Z", fixedNow)).toBe(
      "2026-12-01T10:30:00Z"
    );
    expect(normalizePublishedTimestamp("not-a-timestamp", fixedNow)).toBe(
      "2026-12-05T12:00:00Z"
    );

    const normalized = normalizeGNewsArticle(
      {
        title: "  AI   Chips Reach  40% Gain ",
        description: "Summary line",
        content: "",
        url: "https://example.com/ai-chips",
        image: "ftp://invalid.example.com/img.png",
        publishedAt: "2026-12-01T10:30:00Z",
        source: { name: "TechLedger" },
      },
      "Tech",
      fixedNow
    );

    expect(normalized).toEqual({
      id: buildArticleId("https://example.com/ai-chips"),
      title: "AI Chips Reach 40% Gain",
      description: "Summary line",
      content: "Summary line",
      imageUrl: null,
      source: "TechLedger",
      author: "TechLedger",
      publishedAt: "2026-12-01T10:30:00Z",
      category: "Tech",
      url: "https://example.com/ai-chips",
      hasFullContent: false,
    });
  });

  it("removes duplicate URLs and duplicate titles cleanly", () => {
    const first = normalizeGNewsArticle(
      {
        title: "Headline One",
        url: "https://example.com/article-1",
        source: { name: "SourceA" },
      },
      "Tech"
    )!;
    const sameUrlDifferentCase = normalizeGNewsArticle(
      {
        title: "Headline One Variant",
        url: "  HTTPS://EXAMPLE.COM/article-1  ",
        source: { name: "SourceB" },
      },
      "Tech"
    )!;
    const sameTitleDifferentUrl = normalizeGNewsArticle(
      {
        title: "headline one",
        url: "https://example.com/article-1-mirror",
        source: { name: "SourceC" },
      },
      "Tech"
    )!;
    const distinct = normalizeGNewsArticle(
      {
        title: "Headline Two",
        url: "https://example.com/article-2",
        source: { name: "SourceD" },
      },
      "Tech"
    )!;

    const deduped = deduplicateArticles([
      first,
      sameUrlDifferentCase,
      sameTitleDifferentUrl,
      distinct,
    ]);
    expect(deduped).toHaveLength(2);
    expect(deduped.map((a) => a.url)).toEqual([
      "https://example.com/article-1",
      "https://example.com/article-2",
    ]);
  });

  it("normalizes NewsAPI articles, removes [Removed] placeholders, and sorts newest first", () => {
    const fixedNow = new Date("2026-12-05T12:00:00.000Z");

    const removed = normalizeNewsApiArticle(
      {
        title: "[Removed]",
        url: "https://removed.example.com",
        source: { name: "Removed" },
      },
      "Finance",
      fixedNow
    );
    expect(removed).toBeNull();

    const older = normalizeNewsApiArticle(
      {
        title: "Central Banks Signal Steady Policy",
        description: "Summary from NewsAPI.",
        content: "Body content [+800 chars]",
        url: "https://example.com/central-banks",
        urlToImage: "https://example.com/banks.png",
        author: "Jane Doe",
        publishedAt: "2026-12-01T08:00:00Z",
        source: { name: "MarketPulse" },
      },
      "Finance",
      fixedNow
    )!;

    const newer = normalizeGNewsArticle(
      {
        title: "Newer GNews Article",
        url: "https://example.com/newer",
        publishedAt: "2026-12-02T10:00:00Z",
        source: { name: "TechWire" },
      },
      "Finance",
      fixedNow
    )!;

    expect(older.imageUrl).toBe("https://example.com/banks.png");
    expect(older.author).toBe("Jane Doe");
    expect(older.source).toBe("MarketPulse");
    expect(older.id).toBe(buildArticleId("https://example.com/central-banks"));

    const sorted = sortArticlesNewestFirst([older, newer]);
    expect(sorted.map((a) => a.id)).toEqual([newer.id, older.id]);
  });
});
