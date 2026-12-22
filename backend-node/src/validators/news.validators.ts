import { z } from "zod";
import type {
  NewsCategory,
  TrendingCategoryFilter,
  TrendingWindow,
} from "../models/news.model";
import { AppError } from "../utils/AppError";
import { normalizeCategory } from "../utils/articleNormalization";

const POSITIVE_INT_STRING_RE = /^\d+$/;

function parseBoundedIntQuery(
  rawValue: unknown,
  fieldName: string,
  defaultValue: number,
  min: number,
  max: number
): number {
  if (rawValue === undefined) {
    return defaultValue;
  }
  if (typeof rawValue !== "string") {
    throw new AppError(
      `Invalid ${fieldName} query parameter: expected an integer between ${min} and ${max}.`,
      400
    );
  }
  const trimmed = rawValue.trim();
  if (trimmed.length === 0) {
    return defaultValue;
  }
  if (!POSITIVE_INT_STRING_RE.test(trimmed)) {
    throw new AppError(
      `Invalid ${fieldName} query parameter: expected an integer between ${min} and ${max}.`,
      400
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new AppError(
      `Invalid ${fieldName} query parameter: expected an integer between ${min} and ${max}.`,
      400
    );
  }
  return parsed;
}

export interface ParsedNewsFeedQuery {
  category: NewsCategory;
  page: number;
  limit: number;
}

export function parseNewsFeedQuery(query: unknown): ParsedNewsFeedQuery {
  if (typeof query !== "object" || query === null) {
    throw new AppError("Invalid query parameters.", 400);
  }
  const record = query as Record<string, unknown>;

  let category: NewsCategory = "Tech";
  if (record.category !== undefined) {
    if (typeof record.category !== "string") {
      throw new AppError(
        "Invalid category. Allowed categories: Tech, Finance, Global, Sports.",
        400
      );
    }
    const rawCat = record.category.trim();
    category = rawCat.length === 0 ? "Tech" : normalizeCategory(rawCat);
  }

  const page = parseBoundedIntQuery(record.page, "page", 1, 1, 50);
  const limit = parseBoundedIntQuery(record.limit, "limit", 10, 1, 20);

  return { category, page, limit };
}

const articleIdSchema = z
  .string({ error: "Invalid article ID." })
  .transform((val) => val.trim())
  .refine(
    (val) =>
      val.length >= 1 &&
      val.length <= 256 &&
      !/[\s\x00-\x1f\x7f]/.test(val),
    {
      message: "Invalid article ID.",
    }
  );

export function parseArticleIdParam(rawId: unknown): string {
  const result = articleIdSchema.safeParse(rawId);
  if (!result.success) {
    throw new AppError("Invalid article ID.", 400);
  }
  return result.data;
}

export interface ParsedRelatedNewsQuery {
  limit: number;
}

export function parseRelatedNewsQuery(query: unknown): ParsedRelatedNewsQuery {
  if (query === undefined || query === null) {
    return { limit: 5 };
  }
  if (typeof query !== "object" || Array.isArray(query)) {
    throw new AppError("Invalid query parameters.", 400);
  }
  const record = query as Record<string, unknown>;
  const limit = parseBoundedIntQuery(record.limit, "limit", 5, 1, 12);
  return { limit };
}

export interface ParsedTrendingNewsQuery {
  window: TrendingWindow;
  category: TrendingCategoryFilter;
  limit: number;
}

export function parseTrendingNewsQuery(query: unknown): ParsedTrendingNewsQuery {
  if (query === undefined || query === null) {
    return { window: "24h", category: "all", limit: 8 };
  }
  if (typeof query !== "object" || Array.isArray(query)) {
    throw new AppError("Invalid query parameters.", 400);
  }

  const record = query as Record<string, unknown>;

  let windowValue: TrendingWindow = "24h";
  if (record.window !== undefined) {
    if (typeof record.window !== "string") {
      throw new AppError(
        "Invalid window query parameter. Allowed windows: 24h, 7d.",
        400
      );
    }
    const normalizedWindow = record.window.trim().toLowerCase();
    if (normalizedWindow === "" || normalizedWindow === "24h") {
      windowValue = "24h";
    } else if (normalizedWindow === "7d") {
      windowValue = "7d";
    } else {
      throw new AppError(
        "Invalid window query parameter. Allowed windows: 24h, 7d.",
        400
      );
    }
  }

  let categoryValue: TrendingCategoryFilter = "all";
  if (record.category !== undefined) {
    if (typeof record.category !== "string") {
      throw new AppError(
        "Invalid category. Allowed categories: all, Tech, Finance, Global, Sports.",
        400
      );
    }
    const trimmedCategory = record.category.trim();
    if (
      trimmedCategory.length === 0 ||
      trimmedCategory.toLowerCase() === "all"
    ) {
      categoryValue = "all";
    } else {
      categoryValue = normalizeCategory(trimmedCategory);
    }
  }

  const limit = parseBoundedIntQuery(record.limit, "limit", 8, 1, 20);
  return {
    window: windowValue,
    category: categoryValue,
    limit,
  };
}

export interface ParsedRecommendationsQuery {
  limit: number;
}

export function parseRecommendationsQuery(
  query: unknown
): ParsedRecommendationsQuery {
  if (query === undefined || query === null) {
    return { limit: 10 };
  }
  if (typeof query !== "object" || Array.isArray(query)) {
    throw new AppError("Invalid query parameters.", 400);
  }
  const record = query as Record<string, unknown>;
  const limit = parseBoundedIntQuery(record.limit, "limit", 10, 1, 20);
  return { limit };
}
