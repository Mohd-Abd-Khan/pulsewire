import type { NextFunction, Request, Response } from "express";
import {
  createNewsService,
  defaultNewsService,
  NewsServiceDeps,
} from "../services/news.service";
import {
  parseArticleIdParam,
  parseNewsFeedQuery,
} from "../validators/news.validators";

export type NewsControllerDeps = NewsServiceDeps;

export function createNewsController(deps?: NewsControllerDeps) {
  const newsService = deps ? createNewsService(deps) : defaultNewsService;

  async function getNews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const query = parseNewsFeedQuery(req.query);
      const feed = await newsService.getCategoryNewsFeed(query);
      res.status(200).json(feed);
    } catch (err) {
      next(err);
    }
  }

  async function getNewsArticleById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const articleId = parseArticleIdParam(req.params.id);
      const article = await newsService.getArticleDetail(articleId);
      res.status(200).json(article);
    } catch (err) {
      next(err);
    }
  }

  return {
    getNews,
    getNewsArticleById,
  };
}
