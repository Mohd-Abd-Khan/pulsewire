import { Router } from "express";
import {
  createHealthController,
  getHealth,
  HealthControllerDeps,
} from "../controllers/health.controller";

export function createHealthRouter(deps?: HealthControllerDeps): Router {
  const router = Router();
  router.get("/", deps ? createHealthController(deps) : getHealth);
  return router;
}

const healthRouter = createHealthRouter();

export default healthRouter;
