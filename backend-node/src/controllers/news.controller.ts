import type { NextFunction, Request, Response } from "express";
import {
  createNewsService,
  defaultNewsService,
  NewsServiceDeps,
} from "../services/news.service";
import { getPersonalizedRecommendationsForUser } from "../services/recommendations.service";
import { AppError } from "../utils/AppError";
import {
  parseArticleIdParam,
  parseNewsFeedQuery,
  parseRecommendationsQuery,
  parseRelatedNewsQuery,
  parseTrendingNewsQuery,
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

  async function getRelatedNews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const articleId = parseArticleIdParam(req.params.id);
      const query = parseRelatedNewsQuery(req.query);
      const related = await newsService.getRelatedArticles({
        articleId,
        limit: query.limit,
      });
      res.status(200).json(related);
    } catch (err) {
      next(err);
    }
  }

  async function getTrendingNews(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const query = parseTrendingNewsQuery(req.query);
      const trending = await newsService.getTrendingTopics(query);
      res.status(200).json(trending);
    } catch (err) {
      next(err);
    }
  }

  async function getRecommendations(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user?.id) {
        throw new AppError("Authentication required.", 401);
      }
      const query = parseRecommendationsQuery(req.query);
      const result = await getPersonalizedRecommendationsForUser(
        req.user,
        query.limit,
        {
          db: deps?.db,
          config: deps?.config,
          articleCache: deps?.articleCache,
          newsService,
          now: deps?.now,
        }
      );
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  return {
    getNews,
    getNewsArticleById,
    getRelatedNews,
    getTrendingNews,
    getRecommendations,
  };
}
