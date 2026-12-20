import path from "path";
import dotenv from "dotenv";
import type { CookieOptions } from "express";
import { z } from "zod";

dotenv.config({ path: path.resolve(process.cwd(), ".env") });

export type NodeEnv = "development" | "production" | "test";
export type TrustProxySetting = boolean | number | string;
export type RateLimitStoreMode = "memory";

export interface EnvConfig {
  port: number;
  nodeEnv: NodeEnv;
  corsOrigins: string[];
  trustProxy: TrustProxySetting;
  rateLimitStore: RateLimitStoreMode;
  mongodbUri: string;
  mongodbDbName: string;
  frontendUrl: string;
  cookieCrossSite: boolean;
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
  jwtIssuer: string;
  jwtAudience: string;
  jwtAccessExpiresIn: string;
  jwtRefreshExpiresDays: number;
  otpHmacSecret: string;
  otpExpiryMinutes: number;
  otpResendCooldownSeconds: number;
  otpMaxAttempts: number;
  brevoApiKey: string;
  brevoSenderEmail: string;
  brevoSenderName: string;
  googleClientId: string;
  googleClientSecret: string;
  googleCallbackUrl: string;
  oauthTxSecret: string;
  gnewsApiKey: string;
  newsApiKey: string;
  newsApiCountry: string;
  aiServiceUrl: string;
  aiInternalSecret: string;
  aiRequestTimeoutMs: number;
  aiRateLimitWindowMs: number;
  aiRateLimitMaxRequests: number;
}

export interface AuthEnvConfig extends EnvConfig {
  jwtAccessSecret: string;
  jwtRefreshSecret: string;
}

export interface BrevoEnvConfig extends EnvConfig {
  brevoApiKey: string;
  brevoSenderEmail: string;
  brevoSenderName: string;
}

export interface GoogleOAuthEnvConfig extends EnvConfig {
  googleClientId: string;
  googleClientSecret: string;
  googleCallbackUrl: string;
  frontendUrl: string;
  oauthTxSecret: string;
}

export interface GNewsEnvConfig extends EnvConfig {
  gnewsApiKey: string;
}

export interface NewsApiEnvConfig extends EnvConfig {
  newsApiKey: string;
  newsApiCountry: string;
}

export interface AiServiceEnvConfig extends EnvConfig {
  aiServiceUrl: string;
  aiInternalSecret: string;
}

const HTTP_URL_REGEX = /^https?:\/\/[^\s/$.?#].[^\s]*$/i;
const DURATION_REGEX = /^\d+[smhd]$/;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function isValidHttpUrl(value: string): boolean {
  if (!HTTP_URL_REGEX.test(value)) {
    return false;
  }
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function emptyToDefault(defaultValue: string) {
  return (val: unknown): string => {
    if (typeof val !== "string") {
      return defaultValue;
    }
    const trimmed = val.trim();
    return trimmed.length === 0 ? defaultValue : trimmed;
  };
}

function parseIntField(
  fieldName: string,
  defaultValue: number,
  min: number,
  max: number
) {
  return z.preprocess(
    (val) => {
      if (val === undefined || val === null) {
        return defaultValue;
      }
      if (typeof val === "string") {
        const trimmed = val.trim();
        if (trimmed === "") {
          return defaultValue;
        }
        return Number(trimmed);
      }
      return val;
    },
    z
      .number({
        error: `Invalid ${fieldName} configuration: expected an integer between ${min} and ${max}.`,
      })
      .int(
        `Invalid ${fieldName} configuration: expected an integer between ${min} and ${max}.`
      )
      .min(
        min,
        `Invalid ${fieldName} configuration: expected an integer between ${min} and ${max}.`
      )
      .max(
        max,
        `Invalid ${fieldName} configuration: expected an integer between ${min} and ${max}.`
      )
  );
}

function parseBooleanFlag(fieldName: string, defaultValue: boolean) {
  return z.preprocess(
    (val) => {
      if (val === undefined || val === null) {
        return defaultValue;
      }
      if (typeof val === "boolean") {
        return val;
      }
      if (typeof val === "string") {
        const normalized = val.trim().toLowerCase();
        if (normalized === "") {
          return defaultValue;
        }
        if (normalized === "true") {
          return true;
        }
        if (normalized === "false") {
          return false;
        }
      }
      return Symbol("invalid-boolean");
    },
    z.boolean({
      error: `Invalid ${fieldName} configuration: expected true or false.`,
    })
  );
}

const rawEnvSchema = z
  .object({
    PORT: parseIntField("PORT", 5000, 1, 65535),
    NODE_ENV: z.preprocess(
      (val) =>
        typeof val === "string" && val.trim().length > 0
          ? val.trim().toLowerCase()
          : "development",
      z.enum(["development", "production", "test"], {
        error:
          "Invalid NODE_ENV configuration: expected development, production, or test.",
      })
    ),
    CORS_ORIGIN: z.preprocess(
      emptyToDefault("http://localhost:5173"),
      z
        .string()
        .transform((val) =>
          val
            .split(",")
            .map((origin) => origin.trim())
            .filter((origin) => origin.length > 0)
        )
        .refine((origins) => origins.length > 0, {
          message:
            "Invalid CORS_ORIGIN configuration: at least one origin must be specified.",
        })
        .refine(
          (origins) =>
            origins.every(
              (origin) => origin === "*" || isValidHttpUrl(origin)
            ),
          {
            message:
              "Invalid CORS_ORIGIN entry: origins must start with http:// or https://.",
          }
        )
    ),
    TRUST_PROXY: z.preprocess(
      (val): TrustProxySetting => {
        if (val === undefined || val === null) {
          return false;
        }
        const trimmed = String(val).trim();
        if (trimmed === "" || trimmed.toLowerCase() === "false") {
          return false;
        }
        if (trimmed.toLowerCase() === "true") {
          return true;
        }
        if (/^\d+$/.test(trimmed)) {
          return Number(trimmed);
        }
        return trimmed;
      },
      z.union([
        z.boolean(),
        z
          .number()
          .int()
          .min(0, "Invalid TRUST_PROXY configuration: hop count must be 0..10.")
          .max(10, "Invalid TRUST_PROXY configuration: hop count must be 0..10."),
        z
          .string()
          .refine(
            (v) =>
              ["loopback", "linklocal", "uniquelocal"].includes(v) ||
              /^[\da-fA-F.:,/]+$/.test(v),
            {
              message:
                "Invalid TRUST_PROXY configuration: expected false, true, hop count (0-10), loopback/linklocal/uniquelocal, or IP/CIDR.",
            }
          ),
      ])
    ),
    RATE_LIMIT_STORE: z.preprocess(
      emptyToDefault("memory"),
      z.enum(["memory"], {
        error:
          "Invalid RATE_LIMIT_STORE configuration: currently only 'memory' is supported.",
      })
    ),
    MONGODB_URI: z.preprocess(
      emptyToDefault(""),
      z
        .string()
        .refine(
          (val) =>
            val === "" ||
            val.startsWith("mongodb://") ||
            val.startsWith("mongodb+srv://"),
          {
            message:
              "Invalid MONGODB_URI configuration: URI must start with mongodb:// or mongodb+srv://.",
          }
        )
    ),
    MONGODB_DB_NAME: z.preprocess(
      emptyToDefault("news_aggregator"),
      z
        .string()
        .min(
          1,
          "Invalid MONGODB_DB_NAME configuration: database name must not be empty."
        )
    ),
    FRONTEND_URL: z.preprocess(
      emptyToDefault("http://localhost:5173"),
      z.string().refine(isValidHttpUrl, {
        message:
          "Invalid FRONTEND_URL configuration: must be a valid http:// or https:// URL.",
      })
    ),
    COOKIE_CROSS_SITE: parseBooleanFlag("COOKIE_CROSS_SITE", false),
    JWT_ACCESS_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    JWT_REFRESH_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    JWT_ISSUER: z.preprocess(
      emptyToDefault("pulsewire-api"),
      z.string().min(1, "Invalid JWT_ISSUER configuration: must not be empty.")
    ),
    JWT_AUDIENCE: z.preprocess(
      emptyToDefault("pulsewire-client"),
      z
        .string()
        .min(1, "Invalid JWT_AUDIENCE configuration: must not be empty.")
    ),
    JWT_ACCESS_EXPIRES_IN: z.preprocess(
      emptyToDefault("15m"),
      z.string().regex(DURATION_REGEX, {
        message:
          "Invalid JWT_ACCESS_EXPIRES_IN configuration: expected duration such as 15m or 900s.",
      })
    ),
    JWT_REFRESH_EXPIRES_DAYS: parseIntField(
      "JWT_REFRESH_EXPIRES_DAYS",
      7,
      1,
      90
    ),
    OTP_HMAC_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    OTP_EXPIRY_MINUTES: parseIntField("OTP_EXPIRY_MINUTES", 5, 1, 60),
    OTP_RESEND_COOLDOWN_SECONDS: parseIntField(
      "OTP_RESEND_COOLDOWN_SECONDS",
      60,
      10,
      600
    ),
    OTP_MAX_ATTEMPTS: parseIntField("OTP_MAX_ATTEMPTS", 5, 1, 20),
    BREVO_API_KEY: z.preprocess(emptyToDefault(""), z.string()),
    BREVO_SENDER_EMAIL: z.preprocess(
      emptyToDefault(""),
      z
        .string()
        .refine((val) => val === "" || EMAIL_REGEX.test(val), {
          message:
            "Invalid BREVO_SENDER_EMAIL configuration: must be a valid email address.",
        })
    ),
    BREVO_SENDER_NAME: z.preprocess(
      emptyToDefault("PulseWire"),
      z
        .string()
        .min(
          1,
          "Invalid BREVO_SENDER_NAME configuration: must not be empty."
        )
    ),
    GOOGLE_CLIENT_ID: z.preprocess(emptyToDefault(""), z.string()),
    GOOGLE_CLIENT_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    GOOGLE_CALLBACK_URL: z.preprocess(
      emptyToDefault("http://localhost:5000/api/auth/google/callback"),
      z.string().refine(isValidHttpUrl, {
        message:
          "Invalid GOOGLE_CALLBACK_URL configuration: must be a valid http:// or https:// URL.",
      })
    ),
    OAUTH_TX_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    GNEWS_API_KEY: z.preprocess(emptyToDefault(""), z.string()),
    NEWS_API_KEY: z.preprocess(emptyToDefault(""), z.string()),
    NEWSAPI_COUNTRY: z.preprocess(
      emptyToDefault("us"),
      z
        .string()
        .regex(
          /^[a-z]{2}$/i,
          "Invalid NEWSAPI_COUNTRY configuration: expected a 2-letter ISO country code."
        )
        .transform((val) => val.toLowerCase())
    ),
    AI_SERVICE_URL: z.preprocess(
      emptyToDefault(""),
      z
        .string()
        .refine((val) => val === "" || isValidHttpUrl(val), {
          message:
            "Invalid AI_SERVICE_URL configuration: must be a valid http:// or https:// URL.",
        })
        .transform((val) => val.replace(/\/$/, ""))
    ),
    AI_INTERNAL_SECRET: z.preprocess(emptyToDefault(""), z.string()),
    AI_REQUEST_TIMEOUT_MS: parseIntField(
      "AI_REQUEST_TIMEOUT_MS",
      25000,
      1000,
      120000
    ),
    AI_RATE_LIMIT_WINDOW_MS: parseIntField(
      "AI_RATE_LIMIT_WINDOW_MS",
      900000,
      10000,
      3600000
    ),
    AI_RATE_LIMIT_MAX_REQUESTS: parseIntField(
      "AI_RATE_LIMIT_MAX_REQUESTS",
      30,
      1,
      500
    ),
  })
  .superRefine((data, ctx) => {
    if (data.COOKIE_CROSS_SITE && data.NODE_ENV !== "production") {
      ctx.addIssue({
        code: "custom",
        path: ["COOKIE_CROSS_SITE"],
        message:
          "COOKIE_CROSS_SITE=true is only permitted when NODE_ENV=production.",
      });
    }
    if (data.COOKIE_CROSS_SITE && data.CORS_ORIGIN.includes("*")) {
      ctx.addIssue({
        code: "custom",
        path: ["CORS_ORIGIN"],
        message:
          "Wildcard CORS_ORIGIN=* is not permitted when COOKIE_CROSS_SITE=true.",
      });
    }
  });

const authSecretsSchema = z.object({
  jwtAccessSecret: z
    .string()
    .min(
      32,
      "Invalid JWT_ACCESS_SECRET configuration: must be at least 32 characters."
    ),
  jwtRefreshSecret: z
    .string()
    .min(
      32,
      "Invalid JWT_REFRESH_SECRET configuration: must be at least 32 characters."
    ),
  otpHmacSecret: z
    .string()
    .refine(
      (val) => val === "" || val.length >= 32,
      "Invalid OTP_HMAC_SECRET configuration: must be at least 32 characters when provided."
    ),
  oauthTxSecret: z
    .string()
    .refine(
      (val) => val === "" || val.length >= 32,
      "Invalid OAUTH_TX_SECRET configuration: must be at least 32 characters when provided."
    ),
});

const brevoConfigSchema = z.object({
  brevoApiKey: z
    .string()
    .min(1, "Invalid BREVO_API_KEY configuration: API key is required."),
  brevoSenderEmail: z
    .string()
    .regex(
      EMAIL_REGEX,
      "Invalid BREVO_SENDER_EMAIL configuration: a valid sender email is required."
    ),
  brevoSenderName: z
    .string()
    .min(
      1,
      "Invalid BREVO_SENDER_NAME configuration: sender name is required."
    ),
});

const googleOAuthConfigSchema = z.object({
  googleClientId: z
    .string()
    .min(
      1,
      "Invalid GOOGLE_CLIENT_ID configuration: client ID is required."
    ),
  googleClientSecret: z
    .string()
    .min(
      1,
      "Invalid GOOGLE_CLIENT_SECRET configuration: client secret is required."
    ),
  googleCallbackUrl: z.string().refine(isValidHttpUrl, {
    message:
      "Invalid GOOGLE_CALLBACK_URL configuration: must be a valid http:// or https:// URL.",
  }),
  frontendUrl: z.string().refine(isValidHttpUrl, {
    message:
      "Invalid FRONTEND_URL configuration: must be a valid http:// or https:// URL.",
  }),
  oauthTxSecret: z
    .string()
    .min(
      32,
      "Invalid OAUTH_TX_SECRET configuration: must be at least 32 characters."
    ),
});

const gnewsConfigSchema = z.object({
  gnewsApiKey: z
    .string()
    .min(1, "Invalid GNEWS_API_KEY configuration: API key is required."),
});

const newsApiConfigSchema = z.object({
  newsApiKey: z
    .string()
    .min(1, "Invalid NEWS_API_KEY configuration: API key is required."),
  newsApiCountry: z
    .string()
    .regex(
      /^[a-z]{2}$/i,
      "Invalid NEWSAPI_COUNTRY configuration: expected a 2-letter ISO country code."
    ),
});

function formatValidationError(error: z.ZodError): Error {
  const messages = error.issues.map((issue) => issue.message);
  return new Error(messages.join(" "));
}

export function loadEnvConfig(
  rawEnv: Record<string, string | undefined> = process.env
): EnvConfig {
  const parsed = rawEnvSchema.safeParse(rawEnv);
  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  const d = parsed.data;
  return {
    port: d.PORT,
    nodeEnv: d.NODE_ENV,
    corsOrigins: d.CORS_ORIGIN,
    trustProxy: d.TRUST_PROXY,
    rateLimitStore: d.RATE_LIMIT_STORE,
    mongodbUri: d.MONGODB_URI,
    mongodbDbName: d.MONGODB_DB_NAME,
    frontendUrl: d.FRONTEND_URL,
    cookieCrossSite: d.COOKIE_CROSS_SITE,
    jwtAccessSecret: d.JWT_ACCESS_SECRET,
    jwtRefreshSecret: d.JWT_REFRESH_SECRET,
    jwtIssuer: d.JWT_ISSUER,
    jwtAudience: d.JWT_AUDIENCE,
    jwtAccessExpiresIn: d.JWT_ACCESS_EXPIRES_IN,
    jwtRefreshExpiresDays: d.JWT_REFRESH_EXPIRES_DAYS,
    otpHmacSecret: d.OTP_HMAC_SECRET,
    otpExpiryMinutes: d.OTP_EXPIRY_MINUTES,
    otpResendCooldownSeconds: d.OTP_RESEND_COOLDOWN_SECONDS,
    otpMaxAttempts: d.OTP_MAX_ATTEMPTS,
    brevoApiKey: d.BREVO_API_KEY,
    brevoSenderEmail: d.BREVO_SENDER_EMAIL,
    brevoSenderName: d.BREVO_SENDER_NAME,
    googleClientId: d.GOOGLE_CLIENT_ID,
    googleClientSecret: d.GOOGLE_CLIENT_SECRET,
    googleCallbackUrl: d.GOOGLE_CALLBACK_URL,
    oauthTxSecret: d.OAUTH_TX_SECRET,
    gnewsApiKey: d.GNEWS_API_KEY,
    newsApiKey: d.NEWS_API_KEY,
    newsApiCountry: d.NEWSAPI_COUNTRY,
    aiServiceUrl: d.AI_SERVICE_URL,
    aiInternalSecret: d.AI_INTERNAL_SECRET,
    aiRequestTimeoutMs: d.AI_REQUEST_TIMEOUT_MS,
    aiRateLimitWindowMs: d.AI_RATE_LIMIT_WINDOW_MS,
    aiRateLimitMaxRequests: d.AI_RATE_LIMIT_MAX_REQUESTS,
  };
}

export function validateAuthConfig(
  config: EnvConfig = loadEnvConfig()
): AuthEnvConfig {
  const parsed = authSecretsSchema.safeParse({
    jwtAccessSecret: config.jwtAccessSecret,
    jwtRefreshSecret: config.jwtRefreshSecret,
    otpHmacSecret: config.otpHmacSecret,
    oauthTxSecret: config.oauthTxSecret,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

export function validateBrevoConfig(
  config: EnvConfig = loadEnvConfig()
): BrevoEnvConfig {
  const parsed = brevoConfigSchema.safeParse({
    brevoApiKey: config.brevoApiKey,
    brevoSenderEmail: config.brevoSenderEmail,
    brevoSenderName: config.brevoSenderName,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

export function validateGoogleOAuthConfig(
  config: EnvConfig = loadEnvConfig()
): GoogleOAuthEnvConfig {
  const parsed = googleOAuthConfigSchema.safeParse({
    googleClientId: config.googleClientId,
    googleClientSecret: config.googleClientSecret,
    googleCallbackUrl: config.googleCallbackUrl,
    frontendUrl: config.frontendUrl,
    oauthTxSecret: config.oauthTxSecret,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

export function validateGNewsConfig(
  config: EnvConfig = loadEnvConfig()
): GNewsEnvConfig {
  const parsed = gnewsConfigSchema.safeParse({
    gnewsApiKey: config.gnewsApiKey,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

export function validateNewsApiConfig(
  config: EnvConfig = loadEnvConfig()
): NewsApiEnvConfig {
  const parsed = newsApiConfigSchema.safeParse({
    newsApiKey: config.newsApiKey,
    newsApiCountry: config.newsApiCountry,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

const aiServiceConfigSchema = z.object({
  aiServiceUrl: z.string().refine(isValidHttpUrl, {
    message:
      "Invalid AI_SERVICE_URL configuration: internal AI service URL is required.",
  }),
  aiInternalSecret: z
    .string()
    .min(
      16,
      "Invalid AI_INTERNAL_SECRET configuration: must be at least 16 characters."
    ),
});

export function validateAiServiceConfig(
  config: EnvConfig = loadEnvConfig()
): AiServiceEnvConfig {
  const parsed = aiServiceConfigSchema.safeParse({
    aiServiceUrl: config.aiServiceUrl,
    aiInternalSecret: config.aiInternalSecret,
  });

  if (!parsed.success) {
    throw formatValidationError(parsed.error);
  }

  return config;
}

export function getRefreshCookieOptions(
  config: EnvConfig = env
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: config.cookieCrossSite ? "none" : "lax",
    secure: config.nodeEnv === "production" || config.cookieCrossSite,
    path: "/api/auth",
    maxAge: config.jwtRefreshExpiresDays * 24 * 60 * 60 * 1000,
  };
}

export const env: EnvConfig = loadEnvConfig();
