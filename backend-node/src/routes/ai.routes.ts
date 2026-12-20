import { Router } from "express";
import type { RateLimitRequestHandler } from "express-rate-limit";
import { EnvConfig } from "../config/env";
import {
  AiControllerDeps,
  createAiController,
} from "../controllers/ai.controller";
import { createAiRateLimiter } from "../middleware/aiRateLimit.middleware";
import { createRequireAuthMiddleware } from "../middleware/auth.middleware";

export interface AiRouterDeps extends AiControllerDeps {
  config?: EnvConfig;
  aiRateLimiter?: RateLimitRequestHandler;
}

export function createAiRouter(deps?: AiRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuthMiddleware({
    db: deps?.db,
    config: deps?.config,
  });
  const aiRateLimiter =
    deps?.aiRateLimiter ?? createAiRateLimiter(deps?.config);
  const controller = createAiController(deps);

  router.get("/health", requireAuth, controller.getHealth);
  router.post(
    "/ask-article",
    requireAuth,
    aiRateLimiter,
    controller.askArticle
  );
  router.post("/discover", requireAuth, aiRateLimiter, controller.discover);
  router.post("/summarize", requireAuth, aiRateLimiter, controller.summarize);

  return router;
}

const aiRouter = createAiRouter();

export default aiRouter;
