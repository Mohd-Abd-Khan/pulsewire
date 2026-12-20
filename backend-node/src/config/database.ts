import { Db, MongoClient } from "mongodb";
import { loadEnvConfig } from "./env";

export class DatabaseConnectionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "DatabaseConnectionError";
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

export interface DatabaseHealthStatus {
  status: "connected" | "disconnected";
  database: string;
  detail?: string;
}

let client: MongoClient | null = null;
let dbInstance: Db | null = null;
let connectPromise: Promise<Db> | null = null;

async function resetClientSafely(): Promise<void> {
  const existingClient = client;
  client = null;
  dbInstance = null;
  connectPromise = null;

  if (existingClient) {
    try {
      await existingClient.close();
    } catch {
      // Ignore close errors while tearing down a failed or stale client
    }
  }
}

export async function connectDatabase(): Promise<Db> {
  if (dbInstance && client) {
    return dbInstance;
  }

  if (connectPromise) {
    return connectPromise;
  }

  const config = loadEnvConfig();
  if (!config.mongodbUri) {
    throw new DatabaseConnectionError("MONGODB_URI is not configured.");
  }

  connectPromise = (async (): Promise<Db> => {
    const newClient = new MongoClient(config.mongodbUri, {
      serverSelectionTimeoutMS: 8000,
      connectTimeoutMS: 8000,
      socketTimeoutMS: 10000,
    });

    try {
      client = newClient;
      await newClient.connect();
      const db = newClient.db(config.mongodbDbName);
      await db.command({ ping: 1 });
      dbInstance = db;
      return db;
    } catch {
      await resetClientSafely();
      throw new DatabaseConnectionError(
        "Unable to connect to MongoDB. Please verify database availability and configuration."
      );
    } finally {
      connectPromise = null;
    }
  })();

  return connectPromise;
}

export async function getDatabase(): Promise<Db> {
  return connectDatabase();
}

export async function getMongoClient(): Promise<MongoClient> {
  await connectDatabase();
  if (!client) {
    throw new DatabaseConnectionError(
      "MongoDB client is not currently initialized."
    );
  }
  return client;
}

export async function checkDatabaseHealth(): Promise<DatabaseHealthStatus> {
  const config = loadEnvConfig();
  if (!config.mongodbUri) {
    return {
      status: "disconnected",
      database: config.mongodbDbName,
      detail: "MONGODB_URI is not configured.",
    };
  }

  try {
    const db = await connectDatabase();
    await db.command({ ping: 1 });
    return {
      status: "connected",
      database: config.mongodbDbName,
    };
  } catch (err) {
    await resetClientSafely();
    const detail =
      err instanceof DatabaseConnectionError
        ? err.message
        : "Unable to verify MongoDB connectivity.";
    return {
      status: "disconnected",
      database: config.mongodbDbName,
      detail,
    };
  }
}

export async function disconnectDatabase(): Promise<void> {
  await resetClientSafely();
}

export function hasActiveClient(): boolean {
  return client !== null;
}
