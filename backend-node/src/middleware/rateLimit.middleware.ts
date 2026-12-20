import rateLimit, {
  RateLimitRequestHandler,
  Store,
} from "express-rate-limit";
import { EnvConfig, loadEnvConfig, RateLimitStoreMode } from "../config/env";
import { AppError } from "../utils/AppError";

export interface AuthRateLimiters {
  signupLimiter: RateLimitRequestHandler;
  resendOtpLimiter: RateLimitRequestHandler;
  verifyEmailLimiter: RateLimitRequestHandler;
  loginLimiter: RateLimitRequestHandler;
  refreshLimiter: RateLimitRequestHandler;
  googleStartLimiter: RateLimitRequestHandler;
  googleCallbackLimiter: RateLimitRequestHandler;
}

export interface RateLimitStoreFactory {
  readonly mode: RateLimitStoreMode;
  createStore?(prefix: string): Store | undefined;
}

const FIFTEEN_MINUTES_MS = 15 * 60 * 1000;

/**
 * Clean rate-limit store adapter boundary.
 * Currently uses process-local memory storage (express-rate-limit default);
 * multi-instance production deployments can inject a Redis-backed Store here
 * without changing route or middleware contracts.
 */
export function createRateLimitStoreFactory(
  config: EnvConfig = loadEnvConfig()
): RateLimitStoreFactory {
  return {
    mode: config.rateLimitStore,
    createStore: () => undefined,
  };
}

function buildLimiter(
  limit: number,
  prefix: string,
  storeFactory: RateLimitStoreFactory,
  windowMs = FIFTEEN_MINUTES_MS
): RateLimitRequestHandler {
  const store = storeFactory.createStore?.(prefix);
  return rateLimit({
    windowMs,
    limit,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    validate: { xForwardedForHeader: false },
    ...(store ? { store } : {}),
    handler: (_req, _res, next) => {
      next(
        new AppError("Too many requests. Please try again later.", 429)
      );
    },
  });
}

export function createAuthRateLimiters(options?: {
  config?: EnvConfig;
  storeFactory?: RateLimitStoreFactory;
  limits?: Partial<{
    signup: number;
    resendOtp: number;
    verifyEmail: number;
    login: number;
    refresh: number;
    googleStart: number;
    googleCallback: number;
  }>;
}): AuthRateLimiters {
  const factory =
    options?.storeFactory ?? createRateLimitStoreFactory(options?.config);
  return {
    signupLimiter: buildLimiter(options?.limits?.signup ?? 5, "auth:signup", factory),
    resendOtpLimiter: buildLimiter(
      options?.limits?.resendOtp ?? 5,
      "auth:resend-otp",
      factory
    ),
    verifyEmailLimiter: buildLimiter(
      options?.limits?.verifyEmail ?? 10,
      "auth:verify-email",
      factory
    ),
    loginLimiter: buildLimiter(options?.limits?.login ?? 10, "auth:login", factory),
    refreshLimiter: buildLimiter(
      options?.limits?.refresh ?? 30,
      "auth:refresh",
      factory
    ),
    googleStartLimiter: buildLimiter(
      options?.limits?.googleStart ?? 20,
      "auth:google-start",
      factory
    ),
    googleCallbackLimiter: buildLimiter(
      options?.limits?.googleCallback ?? 20,
      "auth:google-callback",
      factory
    ),
  };
}
