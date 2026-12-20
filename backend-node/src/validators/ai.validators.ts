import { z } from "zod";
import type { NewsCategory } from "../models/news.model";
import type { SummaryLength } from "../services/aiClient.service";
import { AppError } from "../utils/AppError";

const VALID_CATEGORIES = ["Tech", "Finance", "Global", "Sports"] as const;
const VALID_SUMMARY_LENGTHS = ["short", "medium", "detailed"] as const;

const askArticleSchema = z
  .object({
    articleId: z
      .string({ error: "articleId is required." })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 1 && val.length <= 256, {
        message: "articleId must be between 1 and 256 characters.",
      }),
    question: z
      .string({ error: "question is required." })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 2 && val.length <= 500, {
        message: "question must be between 2 and 500 characters.",
      }),
    topK: z.number().int().min(1).max(10).optional(),
  })
  .strict();

const discoverAiSchema = z
  .object({
    query: z
      .string({ error: "query is required." })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 2 && val.length <= 500, {
        message: "query must be between 2 and 500 characters.",
      }),
    category: z.enum(VALID_CATEGORIES).optional(),
    page: z.number().int().min(1).max(20).optional(),
    limit: z.number().int().min(1).max(20).optional(),
  })
  .strict();

const summarizeAiSchema = z
  .object({
    articleId: z
      .string({ error: "articleId is required." })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 1 && val.length <= 256, {
        message: "articleId must be between 1 and 256 characters.",
      }),
    summaryLength: z.enum(VALID_SUMMARY_LENGTHS).optional(),
  })
  .strict();

function parseStrict<T>(schema: z.ZodType<T>, payload: unknown): T {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new AppError("Invalid request payload.", 400);
  }
  const parsed = schema.safeParse(payload);
  if (!parsed.success) {
    const first = parsed.error.issues[0];
    const message =
      first?.code === "unrecognized_keys"
        ? "Unexpected fields in AI request payload."
        : first?.message || "Invalid AI request payload.";
    throw new AppError(message, 400);
  }
  return parsed.data;
}

export function parseAskArticlePayload(payload: unknown): {
  articleId: string;
  question: string;
  topK?: number;
} {
  return parseStrict(askArticleSchema, payload);
}

export function parseDiscoverAiPayload(payload: unknown): {
  query: string;
  category?: NewsCategory;
  page?: number;
  limit?: number;
} {
  return parseStrict(discoverAiSchema, payload);
}

export function parseSummarizeAiPayload(payload: unknown): {
  articleId: string;
  summaryLength?: SummaryLength;
} {
  return parseStrict(summarizeAiSchema, payload);
}
