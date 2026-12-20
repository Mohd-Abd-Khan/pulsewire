import type { NextFunction, Request, Response } from "express";
import { AiOrchestrationDeps, createAiService } from "../services/ai.service";
import { AppError } from "../utils/AppError";
import {
  parseAskArticlePayload,
  parseDiscoverAiPayload,
  parseSummarizeAiPayload,
} from "../validators/ai.validators";

export type AiControllerDeps = AiOrchestrationDeps;

export function createAiController(deps?: AiControllerDeps) {
  const aiService = createAiService(deps);

  function requireUserId(req: Request): string {
    if (!req.user?.id) {
      throw new AppError("Authentication required.", 401);
    }
    return req.user.id;
  }

  async function getHealth(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const health = await aiService.getAiHealth();
      res.status(200).json(health);
    } catch (err) {
      next(err);
    }
  }

  async function askArticle(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireUserId(req);
      const payload = parseAskArticlePayload(req.body);
      const result = await aiService.askArticle({
        userId,
        articleId: payload.articleId,
        question: payload.question,
        topK: payload.topK,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  async function discover(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      requireUserId(req);
      const payload = parseDiscoverAiPayload(req.body);
      const result = await aiService.discoverNews(payload);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  async function summarize(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireUserId(req);
      const payload = parseSummarizeAiPayload(req.body);
      const preferredLength =
        payload.summaryLength ??
        req.user?.preferences?.summaryLength ??
        "medium";

      const result = await aiService.summarizeArticle({
        userId,
        articleId: payload.articleId,
        summaryLength: preferredLength,
      });
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  return {
    getHealth,
    askArticle,
    discover,
    summarize,
  };
}
