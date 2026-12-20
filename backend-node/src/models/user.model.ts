import { ObjectId } from "mongodb";

export const USERS_COLLECTION = "users";

export const NEWS_CATEGORIES = ["Tech", "Finance", "Global", "Sports"] as const;
export type NewsCategory = (typeof NEWS_CATEGORIES)[number];

export type AuthProvider = "local" | "google";
export type ThemePreference = "light" | "dark" | "system";
export type SummaryLengthPreference = "short" | "medium" | "detailed";

export interface UserPreferences {
  preferredCategories: NewsCategory[];
  defaultCategory: NewsCategory;
  preferredTopics: string[];
  theme: ThemePreference;
  summaryLength: SummaryLengthPreference;
}

export interface UserDocument {
  _id: ObjectId;
  email: string;
  name: string;
  avatarUrl: string | null;
  passwordHash: string | null;
  authProviders: AuthProvider[];
  googleId: string | null;
  isEmailVerified: boolean;
  preferences: UserPreferences;
  lastLoginAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  authProviders: AuthProvider[];
  isEmailVerified: boolean;
  preferences: UserPreferences;
  createdAt: Date;
  updatedAt: Date;
}

export const DEFAULT_USER_PREFERENCES: UserPreferences = {
  preferredCategories: ["Tech", "Global"],
  defaultCategory: "Tech",
  preferredTopics: [],
  theme: "system",
  summaryLength: "medium",
};

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function createDefaultPreferences(
  overrides?: Partial<UserPreferences>
): UserPreferences {
  return {
    preferredCategories: overrides?.preferredCategories
      ? [...overrides.preferredCategories]
      : [...DEFAULT_USER_PREFERENCES.preferredCategories],
    defaultCategory:
      overrides?.defaultCategory ?? DEFAULT_USER_PREFERENCES.defaultCategory,
    preferredTopics: overrides?.preferredTopics
      ? [...overrides.preferredTopics]
      : [...DEFAULT_USER_PREFERENCES.preferredTopics],
    theme: overrides?.theme ?? DEFAULT_USER_PREFERENCES.theme,
    summaryLength:
      overrides?.summaryLength ?? DEFAULT_USER_PREFERENCES.summaryLength,
  };
}

/**
 * Strict whitelist projection helper.
 * Never exposes passwordHash, googleId, or unapproved internal fields.
 */
export function toPublicUser(doc: UserDocument): PublicUser {
  return {
    id: doc._id.toHexString(),
    email: doc.email,
    name: doc.name,
    avatarUrl: doc.avatarUrl ?? null,
    authProviders: [...doc.authProviders],
    isEmailVerified: doc.isEmailVerified,
    preferences: {
      preferredCategories: [...doc.preferences.preferredCategories],
      defaultCategory: doc.preferences.defaultCategory,
      preferredTopics: [...doc.preferences.preferredTopics],
      theme: doc.preferences.theme,
      summaryLength: doc.preferences.summaryLength,
    },
    createdAt: doc.createdAt,
    updatedAt: doc.updatedAt,
  };
}
