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

import request from "supertest";
import app, { createApp } from "../src/app";
import { disconnectDatabase } from "../src/config/database";
import { loadEnvConfig } from "../src/config/env";
import { createHealthRouter } from "../src/routes/health.routes";
import { createAiClient } from "../src/services/aiClient.service";
import { AppError } from "../src/utils/AppError";

describe("PulseWire Express Health & Error Handling", () => {
  const originalUri = process.env.MONGODB_URI;
  const originalDbName = process.env.MONGODB_DB_NAME;

  beforeEach(async () => {
    await disconnectDatabase();
    jest.clearAllMocks();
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

  it("GET /api/health reports database connected when MongoDB ping succeeds", async () => {
    process.env.MONGODB_URI = "mongodb+srv://user:secret@cluster.example.net";

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.headers["x-powered-by"]).toBeUndefined();
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["referrer-policy"]).toBe("no-referrer");
    expect(res.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(res.body).toEqual(
      expect.objectContaining({
        status: "ok",
        service: "pulsewire-express-backend",
        environment: expect.any(String),
        database: {
          status: "connected",
          database: "news_aggregator",
        },
        newsProvider: expect.objectContaining({
          status: expect.stringMatching(/^(configured|unconfigured)$/),
          provider: expect.stringMatching(/^(combined|gnews|newsapi|none)$/),
        }),
        aiService: expect.objectContaining({
          status: expect.stringMatching(/^(ok|unavailable|unconfigured)$/),
          configured: expect.any(Boolean),
          reachable: expect.any(Boolean),
        }),
        timestamp: expect.any(String),
      })
    );
    expect(Number.isNaN(Date.parse(res.body.timestamp))).toBe(false);
  });

  it("GET /api/health reports newsProvider and aiService readiness cleanly without leaking secrets or stalling on AI outage", async () => {
    const cfg = loadEnvConfig({
      NODE_ENV: "production",
      GNEWS_API_KEY: "secret-gnews-key",
      NEWS_API_KEY: "secret-newsapi-key",
      AI_SERVICE_URL: "http://127.0.0.1:8000",
      AI_INTERNAL_SECRET: "super-secret-internal-ai-token-32chars!",
    });

    const unreachableApp = createApp({
      config: cfg,
      healthRouter: createHealthRouter({
        config: cfg,
        checkDb: async () => ({
          status: "connected",
          database: "news_aggregator",
        }),
        aiClient: createAiClient({
          config: cfg,
          fetchFn: jest.fn(async () => {
            throw new Error("ECONNREFUSED");
          }) as unknown as typeof fetch,
        }),
      }),
    });

    const res = await request(unreachableApp).get("/api/health");
    expect(res.status).toBe(200);
    expect(res.headers["strict-transport-security"]).toContain("max-age=31536000");
    expect(res.body.newsProvider).toEqual({
      status: "configured",
      provider: "combined",
    });
    expect(res.body.aiService).toEqual({
      status: "unavailable",
      configured: true,
      reachable: false,
    });
    const raw = JSON.stringify(res.body);
    expect(raw).not.toContain("secret-gnews-key");
    expect(raw).not.toContain("super-secret-internal-ai-token");
    expect(raw).not.toContain("127.0.0.1:8000");
  });

  it("GET /api/health reports database disconnected when MONGODB_URI is not configured", async () => {
    delete process.env.MONGODB_URI;

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.database).toEqual({
      status: "disconnected",
      database: "news_aggregator",
      detail: "MONGODB_URI is not configured.",
    });
  });

  it("GET /api/health reports database disconnected when MongoDB connection fails", async () => {
    process.env.MONGODB_URI = "mongodb+srv://user:secret@cluster.example.net";
    mockConnect.mockRejectedValueOnce(new Error("Network error"));

    const res = await request(app).get("/api/health");

    expect(res.status).toBe(200);
    expect(res.body.database).toEqual({
      status: "disconnected",
      database: "news_aggregator",
      detail:
        "Unable to connect to MongoDB. Please verify database availability and configuration.",
    });
  });

  it("returns HTTP 404 JSON error for unknown routes", async () => {
    const res = await request(app).get("/api/does-not-exist");

    expect(res.status).toBe(404);
    expect(res.body).toEqual({
      status: "error",
      statusCode: 404,
      detail: "Route not found: GET /api/does-not-exist",
    });
  });

  it("handles unexpected errors safely without leaking internal details", async () => {
    const testApp = createApp((instance) => {
      instance.get("/api/test-unexpected-error", () => {
        throw new Error("Sensitive internal failure detail");
      });
    });

    const res = await request(testApp).get("/api/test-unexpected-error");

    expect(res.status).toBe(500);
    expect(res.body).toEqual({
      status: "error",
      statusCode: 500,
      detail: "An unexpected internal server error occurred.",
    });
    expect(JSON.stringify(res.body)).not.toContain(
      "Sensitive internal failure detail"
    );
  });

  it("handles operational AppError and malformed JSON safely", async () => {
    const testApp = createApp((instance) => {
      instance.get("/api/test-operational-error", () => {
        throw new AppError("Invalid request parameter.", 400);
      });
      instance.post("/api/test-json", (_req, res) => {
        res.status(200).json({ ok: true });
      });
    });

    const opRes = await request(testApp).get("/api/test-operational-error");
    expect(opRes.status).toBe(400);
    expect(opRes.body).toEqual({
      status: "error",
      statusCode: 400,
      detail: "Invalid request parameter.",
    });

    const badJsonRes = await request(testApp)
      .post("/api/test-json")
      .set("Content-Type", "application/json")
      .send("{invalid-json");
    expect(badJsonRes.status).toBe(400);
    expect(badJsonRes.body).toEqual({
      status: "error",
      statusCode: 400,
      detail: "Malformed JSON request payload.",
    });
  });

  it("parses incoming cookies via cookie-parser middleware", async () => {
    const testApp = createApp((instance) => {
      instance.get("/api/test-cookies", (req, res) => {
        res.status(200).json({
          parsedCookie: req.cookies?.pulsewire_test ?? null,
        });
      });
    });

    const res = await request(testApp)
      .get("/api/test-cookies")
      .set("Cookie", ["pulsewire_test=stage1_ok"]);

    expect(res.status).toBe(200);
    expect(res.body).toEqual({ parsedCookie: "stage1_ok" });
  });
});
