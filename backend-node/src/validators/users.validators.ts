import { z } from "zod";
import {
  NEWS_CATEGORIES,
  NewsCategory,
  SummaryLengthPreference,
  ThemePreference,
} from "../models/user.model";
import { AppError } from "../utils/AppError";

const HTML_TAG_RE = /<[^>]*>/g;
const THEMES: readonly ThemePreference[] = ["light", "dark", "system"];
const SUMMARY_LENGTHS: readonly SummaryLengthPreference[] = [
  "short",
  "medium",
  "detailed",
];

function sanitizeProfileName(value: string): string {
  return value.replace(HTML_TAG_RE, "").replace(/\s+/g, " ").trim();
}

function isValidAvatarHttpUrl(value: string): boolean {
  if (value.length === 0 || value.length > 500 || /\s/.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function deduplicateTopics(topics: string[]): string[] {
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const topic of topics) {
    const key = topic.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(topic);
    }
  }
  return unique;
}

export const updateProfileSchema = z
  .object({
    name: z
      .string({ error: "Name must be a string." })
      .transform(sanitizeProfileName)
      .refine((val) => val.length >= 2 && val.length <= 80, {
        message: "Name must be between 2 and 80 characters.",
      })
      .optional(),
    avatarUrl: z
      .union([
        z.null(),
        z
          .string({ error: "Avatar URL must be a valid URL string or null." })
          .transform((val) => val.trim())
          .refine(isValidAvatarHttpUrl, {
            message:
              "Avatar URL must be a valid http:// or https:// URL (max 500 characters).",
          }),
      ])
      .optional(),
  })
  .strict()
  .refine(
    (data) => data.name !== undefined || data.avatarUrl !== undefined,
    {
      message: "At least one profile field (name or avatarUrl) is required.",
    }
  );

export const updatePreferencesSchema = z
  .object({
    preferredCategories: z
      .array(
        z.enum(NEWS_CATEGORIES, {
          error:
            "preferredCategories entries must be one of Tech, Finance, Global, or Sports.",
        }),
        { error: "preferredCategories must be an array of valid categories." }
      )
      .min(1, "preferredCategories must contain at least one category.")
      .refine((categories) => new Set(categories).size === categories.length, {
        message: "preferredCategories must contain unique categories.",
      })
      .optional(),
    defaultCategory: z
      .enum(NEWS_CATEGORIES, {
        error:
          "defaultCategory must be one of Tech, Finance, Global, or Sports.",
      })
      .optional(),
    preferredTopics: z
      .array(
        z
          .string({ error: "Each topic must be a string." })
          .transform((val) => val.trim())
          .refine((val) => val.length >= 2 && val.length <= 40, {
            message: "Each topic must be between 2 and 40 characters.",
          }),
        { error: "preferredTopics must be an array of strings." }
      )
      .max(15, "preferredTopics may contain at most 15 topics.")
      .transform(deduplicateTopics)
      .optional(),
    theme: z
      .enum(THEMES as [ThemePreference, ...ThemePreference[]], {
        error: "theme must be one of light, dark, or system.",
      })
      .optional(),
    summaryLength: z
      .enum(
        SUMMARY_LENGTHS as [
          SummaryLengthPreference,
          ...SummaryLengthPreference[],
        ],
        {
          error: "summaryLength must be one of short, medium, or detailed.",
        }
      )
      .optional(),
  })
  .strict()
  .refine(
    (data) =>
      data.preferredCategories !== undefined ||
      data.defaultCategory !== undefined ||
      data.preferredTopics !== undefined ||
      data.theme !== undefined ||
      data.summaryLength !== undefined,
    {
      message: "At least one preference field must be provided.",
    }
  );

export type UpdateProfileInput = {
  name?: string;
  avatarUrl?: string | null;
};

export type UpdatePreferencesInput = {
  preferredCategories?: NewsCategory[];
  defaultCategory?: NewsCategory;
  preferredTopics?: string[];
  theme?: ThemePreference;
  summaryLength?: SummaryLengthPreference;
};

export function parseUsersPayload<T>(
  schema: z.ZodType<T>,
  payload: unknown
): T {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError("Invalid request payload.", 400);
  }

  const result = schema.safeParse(payload);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message =
      firstIssue?.code === "unrecognized_keys"
        ? "Unexpected or immutable fields in request payload."
        : firstIssue?.message || "Invalid request payload.";
    throw new AppError(message, 400);
  }

  return result.data;
}
