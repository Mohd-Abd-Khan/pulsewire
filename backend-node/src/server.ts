import { Server } from "http";
import type { Socket } from "net";
import type { Express } from "express";
import type { Db } from "mongodb";
import app from "./app";
import { ensureAuthIndexes } from "./config/authIndexes";
import { connectDatabase, disconnectDatabase } from "./config/database";
import { env, EnvConfig } from "./config/env";
import { ensureUserDataIndexes } from "./config/userDataIndexes";

export const DEFAULT_SHUTDOWN_TIMEOUT_MS = 10_000;

export interface BootstrapDatabaseDeps {
  config?: EnvConfig;
  connectDb?: () => Promise<Db>;
  ensureAuth?: (db: Db) => Promise<unknown>;
  ensureUserData?: (db: Db) => Promise<unknown>;
}

/**
 * Connects to MongoDB and guarantees auth + user-data indexes exist
 * before the HTTP server begins accepting incoming traffic.
 */
export async function bootstrapDatabaseAndIndexes(
  deps?: BootstrapDatabaseDeps
): Promise<Db | null> {
  const config = deps?.config ?? env;
  if (!config.mongodbUri) {
    console.warn(
      "[pulsewire-express-backend] MONGODB_URI not configured; running without database connection"
    );
    return null;
  }

  const connect = deps?.connectDb ?? connectDatabase;
  const ensureAuth = deps?.ensureAuth ?? ensureAuthIndexes;
  const ensureUserData = deps?.ensureUserData ?? ensureUserDataIndexes;

  const db = await connect();
  await ensureAuth(db);
  await ensureUserData(db);

  console.log(
    `[pulsewire-express-backend] connected to MongoDB database "${config.mongodbDbName}" with verified indexes`
  );
  return db;
}

export interface ShutdownHandlerDeps {
  server: Pick<Server, "close"> & {
    closeAllConnections?: () => void;
  };
  sockets: Set<Socket>;
  disconnectDb?: () => Promise<void>;
  exit?: (code: number) => void;
  timeoutMs?: number;
  logger?: {
    log: (msg: string) => void;
    error: (msg: string) => void;
  };
}

export function createGracefulShutdownHandler(deps: ShutdownHandlerDeps) {
  let isShuttingDown = false;
  const disconnect = deps.disconnectDb ?? disconnectDatabase;
  const exitFn = deps.exit ?? ((code: number) => process.exit(code));
  const timeoutMs = deps.timeoutMs ?? DEFAULT_SHUTDOWN_TIMEOUT_MS;
  const logger = deps.logger ?? {
    log: (m: string) => console.log(m),
    error: (m: string) => console.error(m),
  };

  return async function shutdown(signal: string): Promise<void> {
    if (isShuttingDown) {
      return;
    }
    isShuttingDown = true;
    logger.log(`[pulsewire-express-backend] received ${signal}, stopping HTTP intake`);

    let forcedByTimeout = false;
    const forceTimer = setTimeout(() => {
      forcedByTimeout = true;
      logger.error(
        `[pulsewire-express-backend] graceful shutdown timed out after ${timeoutMs}ms; force-closing ${deps.sockets.size} socket(s)`
      );
      if (typeof deps.server.closeAllConnections === "function") {
        deps.server.closeAllConnections();
      }
      for (const socket of deps.sockets) {
        try {
          socket.destroy();
        } catch {
          // Ignore already-closed sockets
        }
      }
      void disconnect()
        .catch(() => undefined)
        .finally(() => exitFn(1));
    }, timeoutMs);
    forceTimer.unref?.();

    await new Promise<void>((resolve) => {
      deps.server.close(async (closeErr) => {
        if (forcedByTimeout) {
          resolve();
          return;
        }
        clearTimeout(forceTimer);
        if (closeErr) {
          logger.error(
            `[pulsewire-express-backend] server close error during ${signal}: ${closeErr.message}`
          );
        }
        try {
          await disconnect();
        } catch {
          logger.error("[pulsewire-express-backend] error disconnecting MongoDB");
        }
        logger.log("[pulsewire-express-backend] shutdown complete");
        exitFn(0);
        resolve();
      });
    });
  };
}

export async function startServer(options?: {
  expressApp?: Express;
  config?: EnvConfig;
  connectDb?: () => Promise<Db>;
  ensureAuth?: (db: Db) => Promise<unknown>;
  ensureUserData?: (db: Db) => Promise<unknown>;
  disconnectDb?: () => Promise<void>;
  shutdownTimeoutMs?: number;
}): Promise<Server> {
  const config = options?.config ?? env;
  const expressApp = options?.expressApp ?? app;

  await bootstrapDatabaseAndIndexes({
    config,
    connectDb: options?.connectDb,
    ensureAuth: options?.ensureAuth,
    ensureUserData: options?.ensureUserData,
  });

  const activeSockets = new Set<Socket>();
  const server = await new Promise<Server>((resolve, reject) => {
    const srv = expressApp.listen(config.port, () => {
      console.log(
        `[pulsewire-express-backend] listening on port ${config.port} (${config.nodeEnv})`
      );
      queueMicrotask(() => resolve(srv));
    });
    srv.on("error", reject);
  });

  server.on("connection", (socket) => {
    activeSockets.add(socket);
    socket.on("close", () => {
      activeSockets.delete(socket);
    });
  });

  const shutdown = createGracefulShutdownHandler({
    server,
    sockets: activeSockets,
    disconnectDb: options?.disconnectDb,
    timeoutMs: options?.shutdownTimeoutMs,
  });

  process.on("SIGINT", () => {
    void shutdown("SIGINT");
  });
  process.on("SIGTERM", () => {
    void shutdown("SIGTERM");
  });

  return server;
}

if (require.main === module) {
  void startServer().catch((err) => {
    const message = err instanceof Error ? err.message : "Startup failure.";
    console.error(`[pulsewire-express-backend] fatal startup error: ${message}`);
    process.exit(1);
  });
}
