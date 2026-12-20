import { Router } from "express";
import type { EnvConfig } from "../config/env";
import {
  createUserDataController,
  UserDataControllerDeps,
} from "../controllers/userData.controller";
import { createRequireAuthMiddleware } from "../middleware/auth.middleware";

export interface UserDataRouterDeps extends UserDataControllerDeps {
  config?: EnvConfig;
}

export function createUserDataRouter(deps?: UserDataRouterDeps): Router {
  const router = Router();
  const requireAuth = createRequireAuthMiddleware({
    db: deps?.db,
    config: deps?.config,
  });
  const controller = createUserDataController(deps);

  router.get("/bookmarks", requireAuth, controller.listBookmarks);
  router.post("/bookmarks", requireAuth, controller.addBookmark);
  router.delete("/bookmarks/:id", requireAuth, controller.removeBookmark);

  router.get("/history", requireAuth, controller.listHistory);
  router.post("/history", requireAuth, controller.recordHistory);

  return router;
}

const userDataRouter = createUserDataRouter();

export default userDataRouter;
