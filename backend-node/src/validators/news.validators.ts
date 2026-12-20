import { z } from "zod";
import type { NewsCategory } from "../models/news.model";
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
  .refine((val) => val.length >= 1 && val.length <= 256, {
    message: "Invalid article ID.",
  });

export function parseArticleIdParam(rawId: unknown): string {
  const result = articleIdSchema.safeParse(rawId);
  if (!result.success) {
    throw new AppError("Invalid article ID.", 400);
  }
  return result.data;
}
