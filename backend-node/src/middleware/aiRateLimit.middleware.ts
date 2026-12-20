import rateLimit, {
  ipKeyGenerator,
  RateLimitRequestHandler,
} from "express-rate-limit";
import { EnvConfig, loadEnvConfig } from "../config/env";
import { AppError } from "../utils/AppError";
import {
  createRateLimitStoreFactory,
  RateLimitStoreFactory,
} from "./rateLimit.middleware";

export function createAiRateLimiter(
  config: EnvConfig = loadEnvConfig(),
  storeFactory: RateLimitStoreFactory = createRateLimitStoreFactory(config)
): RateLimitRequestHandler {
  const store = storeFactory.createStore?.("ai:ops");
  return rateLimit({
    windowMs: config.aiRateLimitWindowMs,
    limit: config.aiRateLimitMaxRequests,
    standardHeaders: "draft-8",
    legacyHeaders: false,
    ...(store ? { store } : {}),
    keyGenerator: (req) => {
      if (req.user?.id) {
        return `user:${req.user.id}`;
      }
      return ipKeyGenerator(req.ip ?? "127.0.0.1");
    },
    handler: (_req, _res, next) => {
      next(
        new AppError(
          "Too many AI requests. Please wait a moment before trying again.",
          429
        )
      );
    },
  });
}
