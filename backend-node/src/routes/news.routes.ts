import { Router } from "express";
import {
  createNewsController,
  NewsControllerDeps,
} from "../controllers/news.controller";

export type NewsRouterDeps = NewsControllerDeps;

export function createNewsRouter(deps?: NewsRouterDeps): Router {
  const router = Router();
  const controller = createNewsController(deps);

  router.get("/", controller.getNews);
  router.get("/:id", controller.getNewsArticleById);

  return router;
}

const newsRouter = createNewsRouter();

export default newsRouter;
