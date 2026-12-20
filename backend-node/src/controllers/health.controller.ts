import { NextFunction, Request, Response } from "express";
import { checkDatabaseHealth, DatabaseHealthStatus } from "../config/database";
import {
  EnvConfig,
  loadEnvConfig,
  validateAiServiceConfig,
  validateGNewsConfig,
  validateNewsApiConfig,
} from "../config/env";
import { AiClient, createAiClient } from "../services/aiClient.service";

export interface NewsProviderReadiness {
  status: "configured" | "unconfigured";
  provider: "combined" | "gnews" | "newsapi" | "none";
}

export interface AiServiceReadiness {
  status: "ok" | "unavailable" | "unconfigured";
  configured: boolean;
  reachable: boolean;
}

export interface HealthResponse {
  status: "ok";
  service: string;
  environment: string;
  database: DatabaseHealthStatus;
  newsProvider: NewsProviderReadiness;
  aiService: AiServiceReadiness;
  timestamp: string;
}

export interface HealthControllerDeps {
  config?: EnvConfig;
  checkDb?: () => Promise<DatabaseHealthStatus>;
  aiClient?: AiClient;
  aiProbeTimeoutMs?: number;
}

function getNewsProviderReadiness(config: EnvConfig): NewsProviderReadiness {
  let hasGNews = false;
  let hasNewsApi = false;
  try {
    validateGNewsConfig(config);
    hasGNews = true;
  } catch {
    hasGNews = false;
  }
  try {
    validateNewsApiConfig(config);
    hasNewsApi = true;
  } catch {
    hasNewsApi = false;
  }

  if (hasGNews && hasNewsApi) {
    return { status: "configured", provider: "combined" };
  }
  if (hasGNews) {
    return { status: "configured", provider: "gnews" };
  }
  if (hasNewsApi) {
    return { status: "configured", provider: "newsapi" };
  }
  return { status: "unconfigured", provider: "none" };
}

async function probeAiReadiness(
  config: EnvConfig,
  deps?: HealthControllerDeps
): Promise<AiServiceReadiness> {
  const client = deps?.aiClient ?? createAiClient({ config });

  let configured = client.isConfigured();
  if (!deps?.aiClient) {
    try {
      validateAiServiceConfig(config);
      configured = true;
    } catch {
      configured = false;
    }
  }

  if (!configured && !config.aiServiceUrl && !deps?.aiClient) {
    return {
      status: "unconfigured",
      configured: false,
      reachable: false,
    };
  }

  const probeTimeoutMs = deps?.aiProbeTimeoutMs ?? 3500;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const pyHealth = await Promise.race([
      client.getHealth(),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(new Error("AI health probe timed out")), probeTimeoutMs);
      }),
    ]);
    return {
      status: pyHealth.status === "ok" ? "ok" : "unavailable",
      configured,
      reachable: true,
    };
  } catch {
    return {
      status: "unavailable",
      configured,
      reachable: false,
    };
  } finally {
    if (timer) {
      clearTimeout(timer);
    }
  }
}

export function createHealthController(deps?: HealthControllerDeps) {
  return async function handleGetHealth(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = deps?.config ?? loadEnvConfig();
      const checkDb = deps?.checkDb ?? checkDatabaseHealth;

      const [database, aiService] = await Promise.all([
        checkDb(),
        probeAiReadiness(config, deps),
      ]);

      const payload: HealthResponse = {
        status: "ok",
        service: "pulsewire-express-backend",
        environment: config.nodeEnv,
        database,
        newsProvider: getNewsProviderReadiness(config),
        aiService,
        timestamp: new Date().toISOString(),
      };

      res.status(200).json(payload);
    } catch (err) {
      next(err);
    }
  };
}

export const getHealth = createHealthController();
