/// <reference path="../types/express.d.ts" />
import type { NextFunction, Request, RequestHandler, Response } from "express";
import type { Db } from "mongodb";
import { EnvConfig } from "../config/env";
import { authenticateAccessToken } from "../services/jwt.service";
import { AppError } from "../utils/AppError";

export interface AuthMiddlewareDeps {
  db?: Db;
  config?: EnvConfig;
  missingUserStatus?: 401 | 404;
}

function extractBearerToken(authorizationHeader: unknown): string {
  if (typeof authorizationHeader !== "string") {
    throw new AppError("Authorization header is required.", 401);
  }

  const trimmed = authorizationHeader.trim();
  const parts = trimmed.split(/\s+/);
  if (parts.length !== 2 || parts[0].toLowerCase() !== "bearer" || !parts[1]) {
    throw new AppError("Invalid Authorization header format.", 401);
  }

  return parts[1];
}

export function createRequireAuthMiddleware(
  deps?: AuthMiddlewareDeps
): RequestHandler {
  return async (
    req: Request,
    _res: Response,
    next: NextFunction
  ): Promise<void> => {
    try {
      const token = extractBearerToken(req.headers.authorization);
      const user = await authenticateAccessToken(token, deps);
      req.user = user;
      next();
    } catch (err) {
      next(err);
    }
  };
}

export const requireAuth = createRequireAuthMiddleware();
