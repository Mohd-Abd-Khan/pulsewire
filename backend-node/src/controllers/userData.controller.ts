import type { NextFunction, Request, Response } from "express";
import {
  listBookmarksForUser,
  listHistoryForUser,
  recordHistoryForUser,
  removeBookmarkForUser,
  saveBookmarkForUser,
  UserDataServiceDeps,
} from "../services/userData.service";
import { AppError } from "../utils/AppError";
import {
  parseArticleReferencePayload,
  parseBookmarkArticleIdParam,
  parseUserDataLimitQuery,
} from "../validators/userData.validators";

export type UserDataControllerDeps = UserDataServiceDeps;

export function createUserDataController(deps?: UserDataControllerDeps) {
  function requireAuthenticatedUserId(req: Request): string {
    if (!req.user?.id) {
      throw new AppError("Authentication required.", 401);
    }
    return req.user.id;
  }

  async function listBookmarks(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireAuthenticatedUserId(req);
      const limit = parseUserDataLimitQuery(req.query);
      const data = await listBookmarksForUser(userId, limit, deps);
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  }

  async function addBookmark(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireAuthenticatedUserId(req);
      const payload = parseArticleReferencePayload(req.body);
      const result = await saveBookmarkForUser(userId, payload, deps);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  async function removeBookmark(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireAuthenticatedUserId(req);
      const articleId = parseBookmarkArticleIdParam(req.params.id);
      const result = await removeBookmarkForUser(userId, articleId, deps);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  async function listHistory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireAuthenticatedUserId(req);
      const limit = parseUserDataLimitQuery(req.query);
      const data = await listHistoryForUser(userId, limit, deps);
      res.status(200).json(data);
    } catch (err) {
      next(err);
    }
  }

  async function recordHistory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const userId = requireAuthenticatedUserId(req);
      const payload = parseArticleReferencePayload(req.body);
      const result = await recordHistoryForUser(userId, payload, deps);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  }

  return {
    listBookmarks,
    addBookmark,
    removeBookmark,
    listHistory,
    recordHistory,
  };
}
