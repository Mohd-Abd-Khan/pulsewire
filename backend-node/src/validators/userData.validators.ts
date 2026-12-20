import { z } from "zod";
import { AppError } from "../utils/AppError";

const POSITIVE_INT_RE = /^\d+$/;

const articleFallbackSchema = z
  .object({
    id: z.string().trim().min(1).max(256).optional(),
    title: z.string().trim().min(1).max(1000),
    description: z.string().max(5000).optional(),
    content: z.string().max(30000).optional(),
    imageUrl: z.union([z.string().max(2000), z.null()]).optional(),
    source: z.string().max(300).optional(),
    author: z.string().max(300).optional(),
    publishedAt: z.string().max(100).optional(),
    category: z.string().max(100).optional(),
    url: z
      .string()
      .trim()
      .min(1)
      .max(2000)
      .refine((val) => /^https?:\/\//i.test(val), {
        message: "Article URL must start with http:// or https://.",
      }),
    hasFullContent: z.boolean().optional(),
  })
  .strict();

export const articleReferenceSchema = z
  .object({
    articleId: z
      .string({ error: "articleId is required." })
      .transform((val) => val.trim())
      .refine((val) => val.length >= 1 && val.length <= 256, {
        message: "articleId must be between 1 and 256 characters.",
      }),
    article: articleFallbackSchema.optional(),
  })
  .strict();

export type ArticleReferenceInput = z.infer<typeof articleReferenceSchema>;

export function parseArticleReferencePayload(
  payload: unknown
): ArticleReferenceInput {
  if (
    typeof payload !== "object" ||
    payload === null ||
    Array.isArray(payload)
  ) {
    throw new AppError("Invalid request payload.", 400);
  }

  const parsed = articleReferenceSchema.safeParse(payload);
  if (!parsed.success) {
    const firstIssue = parsed.error.issues[0];
    const message =
      firstIssue?.code === "unrecognized_keys"
        ? "Unexpected fields in request payload."
        : firstIssue?.message || "Invalid article reference payload.";
    throw new AppError(message, 400);
  }

  return parsed.data;
}

export function parseUserDataLimitQuery(query: unknown): number {
  if (typeof query !== "object" || query === null) {
    throw new AppError("Invalid query parameters.", 400);
  }
  const rawLimit = (query as Record<string, unknown>).limit;
  if (rawLimit === undefined) {
    return 50;
  }
  if (typeof rawLimit !== "string") {
    throw new AppError(
      "Invalid limit query parameter: expected an integer between 1 and 200.",
      400
    );
  }
  const trimmed = rawLimit.trim();
  if (trimmed.length === 0) {
    return 50;
  }
  if (!POSITIVE_INT_RE.test(trimmed)) {
    throw new AppError(
      "Invalid limit query parameter: expected an integer between 1 and 200.",
      400
    );
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < 1 || parsed > 200) {
    throw new AppError(
      "Invalid limit query parameter: expected an integer between 1 and 200.",
      400
    );
  }
  return parsed;
}

export function parseBookmarkArticleIdParam(rawId: unknown): string {
  if (typeof rawId !== "string") {
    throw new AppError("Invalid article ID.", 400);
  }
  const trimmed = rawId.trim();
  if (trimmed.length < 1 || trimmed.length > 256) {
    throw new AppError("Invalid article ID.", 400);
  }
  return trimmed;
}
