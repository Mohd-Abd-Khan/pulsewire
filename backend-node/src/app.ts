import cookieParser from "cookie-parser";
import cors from "cors";
import express, { Express, Router } from "express";
import helmet from "helmet";
import { env, EnvConfig } from "./config/env";
import { errorHandler, notFoundHandler } from "./middleware/error.middleware";
import aiRoutes from "./routes/ai.routes";
import authRoutes from "./routes/auth.routes";
import healthRoutes from "./routes/health.routes";
import newsRoutes from "./routes/news.routes";
import userDataRoutes from "./routes/userData.routes";
import usersRoutes from "./routes/users.routes";

export interface CreateAppOptions {
  config?: EnvConfig;
  healthRouter?: Router;
  authRouter?: Router;
  usersRouter?: Router;
  newsRouter?: Router;
  userDataRouter?: Router;
  aiRouter?: Router;
  registerExtraRoutes?: (app: Express) => void;
}

export function createApp(
  optionsOrHook?: ((app: Express) => void) | CreateAppOptions
): Express {
  const options: CreateAppOptions =
    typeof optionsOrHook === "function"
      ? { registerExtraRoutes: optionsOrHook }
      : (optionsOrHook ?? {});
  const activeConfig = options.config ?? env;

  const app = express();

  app.disable("x-powered-by");
  app.set("trust proxy", activeConfig.trustProxy);

  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'none'"],
          frameAncestors: ["'none'"],
          baseUri: ["'none'"],
          formAction: ["'none'"],
        },
      },
      crossOriginResourcePolicy: { policy: "same-site" },
      referrerPolicy: { policy: "no-referrer" },
      hsts:
        activeConfig.nodeEnv === "production"
          ? {
              maxAge: 31536000,
              includeSubDomains: true,
            }
          : false,
    })
  );

  app.use(
    cors({
      origin: activeConfig.corsOrigins,
      credentials: true,
      methods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
      allowedHeaders: ["Content-Type", "Authorization"],
    })
  );

  // Request parsing with safe payload size limits and cookie parsing
  app.use(express.json({ limit: "100kb" }));
  app.use(express.urlencoded({ extended: true, limit: "100kb" }));
  app.use(cookieParser());

  // Routes
  app.use("/api/health", options.healthRouter ?? healthRoutes);
  app.use("/api/auth", options.authRouter ?? authRoutes);
  app.use("/api/users", options.usersRouter ?? usersRoutes);
  app.use("/api/news", options.newsRouter ?? newsRoutes);
  app.use("/api/ai", options.aiRouter ?? aiRoutes);
  app.use("/api", options.userDataRouter ?? userDataRoutes);

  if (options.registerExtraRoutes) {
    options.registerExtraRoutes(app);
  }

  // Centralized 404 & error handling
  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}

const app = createApp();

export default app;
