import type { NextFunction, Request, Response } from "express";
import type { Db } from "mongodb";
import { getDatabase } from "../config/database";
import { toPublicUser } from "../models/user.model";
import {
  findPublicUserById,
  updateUserById,
  updateUserPreferencesById,
} from "../repositories/user.repository";
import { AppError } from "../utils/AppError";
import {
  parseUsersPayload,
  updatePreferencesSchema,
  updateProfileSchema,
} from "../validators/users.validators";

export interface UsersControllerDeps {
  db?: Db;
}

async function runDatabaseOperation<T>(operation: () => Promise<T>): Promise<T> {
  try {
    return await operation();
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError("Database service is currently unavailable.", 503, false);
  }
}

export function createUsersController(deps?: UsersControllerDeps) {
  const resolveDb = async () => deps?.db ?? (await getDatabase());

  async function getMe(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401);
      }

      const user = await runDatabaseOperation(async () => {
        const db = await resolveDb();
        return findPublicUserById(req.user!.id, { db });
      });

      if (!user) {
        throw new AppError("Authenticated user no longer exists.", 404);
      }

      res.status(200).json({ user });
    } catch (err) {
      next(err);
    }
  }

  async function updateProfile(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401);
      }

      const input = parseUsersPayload(updateProfileSchema, req.body);

      const updated = await runDatabaseOperation(async () => {
        const db = await resolveDb();
        return updateUserById(req.user!.id, input, { db });
      });

      if (!updated) {
        throw new AppError("Authenticated user no longer exists.", 404);
      }

      res.status(200).json({
        message: "Profile updated.",
        user: toPublicUser(updated),
      });
    } catch (err) {
      next(err);
    }
  }

  async function updatePreferences(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      if (!req.user) {
        throw new AppError("Authentication required.", 401);
      }

      const input = parseUsersPayload(updatePreferencesSchema, req.body);

      const updated = await runDatabaseOperation(async () => {
        const db = await resolveDb();
        return updateUserPreferencesById(req.user!.id, input, { db });
      });

      if (!updated) {
        throw new AppError("Authenticated user no longer exists.", 404);
      }

      res.status(200).json({
        message: "Preferences updated.",
        preferences: toPublicUser(updated).preferences,
      });
    } catch (err) {
      next(err);
    }
  }

  return {
    getMe,
    updateProfile,
    updatePreferences,
  };
}
