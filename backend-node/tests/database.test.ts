const mockCommand = jest.fn();
const mockDb = jest.fn(() => ({ command: mockCommand }));
const mockConnect = jest.fn();
const mockClose = jest.fn();
const mockMongoClientConstructor = jest.fn(() => ({
  connect: mockConnect,
  db: mockDb,
  close: mockClose,
}));

jest.mock("mongodb", () => ({
  MongoClient: mockMongoClientConstructor,
}));

import {
  checkDatabaseHealth,
  connectDatabase,
  DatabaseConnectionError,
  disconnectDatabase,
  getDatabase,
  hasActiveClient,
} from "../src/config/database";

describe("MongoDB Connection Foundation (Mocked)", () => {
  const originalUri = process.env.MONGODB_URI;
  const originalDbName = process.env.MONGODB_DB_NAME;

  beforeEach(async () => {
    await disconnectDatabase();
    jest.clearAllMocks();
    process.env.MONGODB_URI = "mongodb+srv://user:secret@cluster.example.net";
    process.env.MONGODB_DB_NAME = "news_aggregator";
    mockConnect.mockResolvedValue(undefined);
    mockClose.mockResolvedValue(undefined);
    mockCommand.mockResolvedValue({ ok: 1 });
  });

  afterAll(async () => {
    await disconnectDatabase();
    if (originalUri === undefined) {
      delete process.env.MONGODB_URI;
    } else {
      process.env.MONGODB_URI = originalUri;
    }
    if (originalDbName === undefined) {
      delete process.env.MONGODB_DB_NAME;
    } else {
      process.env.MONGODB_DB_NAME = originalDbName;
    }
  });

  it("connects to news_aggregator and pings successfully", async () => {
    const db = await connectDatabase();

    expect(db).toBeDefined();
    expect(mockMongoClientConstructor).toHaveBeenCalledTimes(1);
    expect(mockConnect).toHaveBeenCalledTimes(1);
    expect(mockDb).toHaveBeenCalledWith("news_aggregator");
    expect(mockCommand).toHaveBeenCalledWith({ ping: 1 });
    expect(hasActiveClient()).toBe(true);
  });

  it("does not duplicate MongoClient across concurrent or sequential calls", async () => {
    const [db1, db2, db3] = await Promise.all([
      connectDatabase(),
      connectDatabase(),
      getDatabase(),
    ]);
    const db4 = await connectDatabase();

    expect(db1).toBe(db2);
    expect(db2).toBe(db3);
    expect(db3).toBe(db4);
    expect(mockMongoClientConstructor).toHaveBeenCalledTimes(1);
    expect(mockConnect).toHaveBeenCalledTimes(1);
  });

  it("handles connection failure safely without exposing URI or credentials", async () => {
    mockConnect.mockRejectedValueOnce(
      new Error("Authentication failed for mongodb+srv://user:secret@cluster.example.net")
    );

    let caughtError: unknown;
    try {
      await connectDatabase();
    } catch (err) {
      caughtError = err;
    }

    expect(caughtError).toBeInstanceOf(DatabaseConnectionError);
    expect((caughtError as Error).message).not.toContain("secret");
    expect((caughtError as Error).message).not.toContain("mongodb+srv://");
    expect(mockClose).toHaveBeenCalledTimes(1);
    expect(hasActiveClient()).toBe(false);
  });

  it("reports disconnected when MONGODB_URI is missing and connected when ping succeeds", async () => {
    delete process.env.MONGODB_URI;
    const unconfigured = await checkDatabaseHealth();
    expect(unconfigured).toEqual({
      status: "disconnected",
      database: "news_aggregator",
      detail: "MONGODB_URI is not configured.",
    });

    process.env.MONGODB_URI = "mongodb+srv://user:secret@cluster.example.net";
    const connected = await checkDatabaseHealth();
    expect(connected).toEqual({
      status: "connected",
      database: "news_aggregator",
    });
  });

  it("reports disconnected if live ping fails after initial connection", async () => {
    await connectDatabase();
    mockCommand.mockRejectedValueOnce(new Error("Socket timeout"));

    const health = await checkDatabaseHealth();

    expect(health).toEqual({
      status: "disconnected",
      database: "news_aggregator",
      detail: "Unable to verify MongoDB connectivity.",
    });
    expect(hasActiveClient()).toBe(false);
  });
});
