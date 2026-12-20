import { Router } from "express";
import type { Db } from "mongodb";
import type { EnvConfig } from "../config/env";
import { createUsersController } from "../controllers/users.controller";
import { createRequireAuthMiddleware } from "../middleware/auth.middleware";

export interface UsersRouterDeps {
  db?: Db;
  config?: EnvConfig;
}

export function createUsersRouter(deps?: UsersRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuthMiddleware({
    db: deps?.db,
    config: deps?.config,
    missingUserStatus: 404,
  });
  const controller = createUsersController({ db: deps?.db });

  router.patch("/me", requireAuth, controller.updateProfile);
  router.patch("/me/preferences", requireAuth, controller.updatePreferences);

  return router;
}

const usersRouter = createUsersRouter();

export default usersRouter;
