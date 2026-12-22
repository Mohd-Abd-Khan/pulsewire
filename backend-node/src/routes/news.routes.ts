import { Router } from "express";
import {
  createNewsController,
  NewsControllerDeps,
} from "../controllers/news.controller";
import { createRequireAuthMiddleware } from "../middleware/auth.middleware";

export type NewsRouterDeps = NewsControllerDeps;

export function createNewsRouter(deps?: NewsRouterDeps): Router {
  const router = Router();
  const controller = createNewsController(deps);
  const requireAuth = createRequireAuthMiddleware({
    db: deps?.db,
    config: deps?.config,
  });

  router.get("/", controller.getNews);
  router.get("/trending", controller.getTrendingNews);
  router.get("/recommendations", requireAuth, controller.getRecommendations);
  router.get("/:id/related", controller.getRelatedNews);
  router.get("/:id", controller.getNewsArticleById);

  return router;
}

const newsRouter = createNewsRouter();

export default newsRouter;
