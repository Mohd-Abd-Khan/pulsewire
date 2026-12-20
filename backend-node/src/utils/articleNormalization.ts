import crypto from "crypto";
import {
  Article,
  CATEGORY_ALIASES,
  GNewsRawArticle,
  NewsApiRawArticle,
  NewsCategory,
} from "../models/news.model";
import { AppError } from "./AppError";

const TRUNCATION_RE = /\s*\[\+?\d+\s*chars\]\s*$/i;

export function normalizeCategory(rawCategory: string): NewsCategory {
  const key = rawCategory.trim().toLowerCase();
  const mapped = CATEGORY_ALIASES[key];
  if (!mapped) {
    throw new AppError(
      "Invalid category. Allowed categories: Tech, Finance, Global, Sports.",
      400
    );
  }
  return mapped;
}

export function cleanText(value: unknown): string {
  if (typeof value !== "string") {
    return "";
  }
  return value.replace(/\s+/g, " ").trim();
}

export function cleanArticleContent(value: unknown): {
  content: string;
  hasFullContent: boolean;
} {
  const raw = cleanText(value);
  if (!raw) {
    return { content: "", hasFullContent: false };
  }

  const wasTruncated = TRUNCATION_RE.test(raw);
  const cleaned = raw.replace(TRUNCATION_RE, "").trim();
  const hasFullContent =
    cleaned.length > 0 && !wasTruncated && cleaned.length > 260;

  return { content: cleaned, hasFullContent };
}

export function normalizePublishedTimestamp(
  value: unknown,
  now: Date = new Date()
): string {
  if (typeof value === "string" && value.trim().length > 0) {
    const parsed = new Date(value.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString().replace(/\.\d{3}Z$/, "Z");
    }
  }
  return now.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function normalizeImageUrl(value: unknown): string | null {
  if (typeof value !== "string") {
    return null;
  }
  const cleaned = value.trim();
  const lower = cleaned.toLowerCase();
  if (lower.startsWith("https://") || lower.startsWith("http://")) {
    return cleaned;
  }
  return null;
}

export function buildArticleId(
  url: string,
  title: string = "",
  source: string = ""
): string {
  const trimmedUrl = url.trim();
  const seed = trimmedUrl
    ? trimmedUrl.toLowerCase()
    : `${title.toLowerCase()}|${source.toLowerCase()}`;
  return crypto.createHash("sha256").update(seed, "utf8").digest("hex").slice(0, 16);
}

interface RawNormalizationFields {
  title: unknown;
  url: unknown;
  imageUrlRaw: unknown;
  source: unknown;
  author: unknown;
  description: unknown;
  content: unknown;
  publishedAt: unknown;
  rejectRemovedPlaceholder?: boolean;
}

function normalizeRawArticle(
  fields: RawNormalizationFields,
  category: string,
  now: Date
): Article | null {
  const title = cleanText(fields.title);
  const url = cleanText(fields.url);
  const lowerUrl = url.toLowerCase();

  if (
    !title ||
    (fields.rejectRemovedPlaceholder && title === "[Removed]") ||
    (!lowerUrl.startsWith("http://") && !lowerUrl.startsWith("https://"))
  ) {
    return null;
  }

  let sourceName = "Unknown Source";
  if (
    fields.source &&
    typeof fields.source === "object" &&
    !Array.isArray(fields.source)
  ) {
    const rawName = (fields.source as { name?: unknown }).name;
    sourceName = cleanText(rawName) || "Unknown Source";
  } else {
    sourceName = cleanText(fields.source) || "Unknown Source";
  }

  const description = cleanText(fields.description);
  const { content: rawContent, hasFullContent } = cleanArticleContent(
    fields.content
  );
  const content = rawContent || description;
  const author = cleanText(fields.author) || sourceName;

  return {
    id: buildArticleId(url, title, sourceName),
    title,
    description,
    content,
    imageUrl: normalizeImageUrl(fields.imageUrlRaw),
    source: sourceName,
    author,
    publishedAt: normalizePublishedTimestamp(fields.publishedAt, now),
    category,
    url,
    hasFullContent,
  };
}

export function normalizeGNewsArticle(
  item: GNewsRawArticle,
  category: string,
  now: Date = new Date()
): Article | null {
  return normalizeRawArticle(
    {
      title: item.title,
      url: item.url,
      imageUrlRaw: item.image,
      source: item.source,
      author: item.author,
      description: item.description,
      content: item.content,
      publishedAt: item.publishedAt,
      rejectRemovedPlaceholder: false,
    },
    category,
    now
  );
}

export function normalizeNewsApiArticle(
  item: NewsApiRawArticle,
  category: string,
  now: Date = new Date()
): Article | null {
  return normalizeRawArticle(
    {
      title: item.title,
      url: item.url,
      imageUrlRaw: item.urlToImage,
      source: item.source,
      author: item.author,
      description: item.description,
      content: item.content,
      publishedAt: item.publishedAt,
      rejectRemovedPlaceholder: true,
    },
    category,
    now
  );
}

export function deduplicateArticles(articles: readonly Article[]): Article[] {
  const seenIds = new Set<string>();
  const seenTitles = new Set<string>();
  const unique: Article[] = [];

  for (const article of articles) {
    const titleKey = article.title.toLowerCase();
    if (seenIds.has(article.id) || seenTitles.has(titleKey)) {
      continue;
    }
    seenIds.add(article.id);
    seenTitles.add(titleKey);
    unique.push(article);
  }

  return unique;
}

export function sortArticlesNewestFirst(
  articles: readonly Article[]
): Article[] {
  return [...articles].sort((a, b) => {
    const timeA = Date.parse(a.publishedAt);
    const timeB = Date.parse(b.publishedAt);
    const validA = Number.isFinite(timeA) ? timeA : 0;
    const validB = Number.isFinite(timeB) ? timeB : 0;
    return validB - validA;
  });
}
