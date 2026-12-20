import {
  getRefreshCookieOptions,
  loadEnvConfig,
  validateAuthConfig,
  validateGNewsConfig,
  validateGoogleOAuthConfig,
  validateNewsApiConfig,
} from "../src/config/env";

describe("Environment Configuration & Zod Validation", () => {
  it("loads safe working defaults without authentication secrets", () => {
    const config = loadEnvConfig({});

    expect(config.port).toBe(5000);
    expect(config.nodeEnv).toBe("development");
    expect(config.corsOrigins).toEqual(["http://localhost:5173"]);
    expect(config.mongodbUri).toBe("");
    expect(config.mongodbDbName).toBe("news_aggregator");
    expect(config.frontendUrl).toBe("http://localhost:5173");
    expect(config.cookieCrossSite).toBe(false);
    expect(config.jwtIssuer).toBe("pulsewire-api");
    expect(config.jwtAudience).toBe("pulsewire-client");
    expect(config.jwtAccessExpiresIn).toBe("15m");
    expect(config.jwtRefreshExpiresDays).toBe(7);
    expect(config.otpExpiryMinutes).toBe(5);
    expect(config.otpResendCooldownSeconds).toBe(60);
    expect(config.otpMaxAttempts).toBe(5);
    expect(config.brevoSenderName).toBe("PulseWire");
    expect(config.googleCallbackUrl).toBe(
      "http://localhost:5000/api/auth/google/callback"
    );
  });

  it("rejects invalid PORT and NODE_ENV values", () => {
    expect(() => loadEnvConfig({ PORT: "0" })).toThrow(/PORT/);
    expect(() => loadEnvConfig({ PORT: "70000" })).toThrow(/PORT/);
    expect(() => loadEnvConfig({ PORT: "not-a-number" })).toThrow(/PORT/);
    expect(() => loadEnvConfig({ NODE_ENV: "staging" })).toThrow(/NODE_ENV/);
  });

  it("rejects invalid URLs and unsafe cross-site cookie flags", () => {
    expect(() => loadEnvConfig({ CORS_ORIGIN: "ftp://localhost:5173" })).toThrow(
      /CORS_ORIGIN/
    );
    expect(() => loadEnvConfig({ FRONTEND_URL: "not-a-url" })).toThrow(
      /FRONTEND_URL/
    );
    expect(() =>
      loadEnvConfig({ GOOGLE_CALLBACK_URL: "javascript:alert(1)" })
    ).toThrow(/GOOGLE_CALLBACK_URL/);
    expect(() =>
      loadEnvConfig({ MONGODB_URI: "http://localhost:27017" })
    ).toThrow(/MONGODB_URI/);
    expect(() =>
      loadEnvConfig({ NODE_ENV: "development", COOKIE_CROSS_SITE: "true" })
    ).toThrow(/COOKIE_CROSS_SITE/);
    expect(() =>
      loadEnvConfig({
        NODE_ENV: "production",
        COOKIE_CROSS_SITE: "true",
        CORS_ORIGIN: "*",
      })
    ).toThrow(/CORS_ORIGIN/);
  });

  it("rejects missing JWT secrets during explicit auth validation", () => {
    const config = loadEnvConfig({});
    expect(() => validateAuthConfig(config)).toThrow(/JWT_ACCESS_SECRET/);
  });

  it("rejects JWT secrets shorter than 32 characters without exposing secret values", () => {
    const shortAccess = "too-short-access-secret-123";
    const shortRefresh = "too-short-refresh-secret-456";
    const config = loadEnvConfig({
      JWT_ACCESS_SECRET: shortAccess,
      JWT_REFRESH_SECRET: shortRefresh,
    });

    let caught: unknown;
    try {
      validateAuthConfig(config);
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(Error);
    const message = (caught as Error).message;
    expect(message).toMatch(/JWT_ACCESS_SECRET/);
    expect(message).toMatch(/32/);
    expect(message).not.toContain(shortAccess);
    expect(message).not.toContain(shortRefresh);
  });

  it("passes explicit auth validation when valid >=32-character JWT secrets are set", () => {
    const config = loadEnvConfig({
      JWT_ACCESS_SECRET: "a".repeat(32),
      JWT_REFRESH_SECRET: "b".repeat(32),
    });

    const authConfig = validateAuthConfig(config);
    expect(authConfig.jwtAccessSecret).toHaveLength(32);
    expect(authConfig.jwtRefreshSecret).toHaveLength(32);
  });

  it("enforces approved refresh cookie policy options per environment", () => {
    const devConfig = loadEnvConfig({ NODE_ENV: "development" });
    expect(getRefreshCookieOptions(devConfig)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/api/auth",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    const prodConfig = loadEnvConfig({ NODE_ENV: "production" });
    expect(getRefreshCookieOptions(prodConfig)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/api/auth",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });
  });

  it("validates Google OAuth config lazily and never exposes secrets in errors", () => {
    const emptyConfig = loadEnvConfig({});
    expect(() => validateGoogleOAuthConfig(emptyConfig)).toThrow(
      /GOOGLE_CLIENT_ID/
    );

    const shortTxSecret = "short-tx-secret";
    const secretVal = "my-super-secret-google-client-value";
    const invalidConfig = loadEnvConfig({
      GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
      GOOGLE_CLIENT_SECRET: secretVal,
      GOOGLE_CALLBACK_URL: "http://localhost:5000/api/auth/google/callback",
      FRONTEND_URL: "http://localhost:5173",
      OAUTH_TX_SECRET: shortTxSecret,
    });

    let caught: unknown;
    try {
      validateGoogleOAuthConfig(invalidConfig);
    } catch (err) {
      caught = err;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toMatch(/OAUTH_TX_SECRET/);
    expect((caught as Error).message).not.toContain(shortTxSecret);
    expect((caught as Error).message).not.toContain(secretVal);

    const validOAuthConfig = validateGoogleOAuthConfig(
      loadEnvConfig({
        GOOGLE_CLIENT_ID: "client-id.apps.googleusercontent.com",
        GOOGLE_CLIENT_SECRET: secretVal,
        GOOGLE_CALLBACK_URL: "http://localhost:5000/api/auth/google/callback",
        FRONTEND_URL: "http://localhost:5173",
        OAUTH_TX_SECRET: "x".repeat(32),
      })
    );
    expect(validOAuthConfig.googleClientId).toBe(
      "client-id.apps.googleusercontent.com"
    );
  });

  it("keeps GNEWS_API_KEY optional at startup and validates it lazily", () => {
    const emptyConfig = loadEnvConfig({});
    expect(emptyConfig.gnewsApiKey).toBe("");
    expect(() => validateGNewsConfig(emptyConfig)).toThrow(/GNEWS_API_KEY/);

    const configured = validateGNewsConfig(
      loadEnvConfig({ GNEWS_API_KEY: "test-gnews-key-value" })
    );
    expect(configured.gnewsApiKey).toBe("test-gnews-key-value");
  });

  it("keeps NEWS_API_KEY optional at startup, validates lazily, and validates NEWSAPI_COUNTRY", () => {
    const emptyConfig = loadEnvConfig({});
    expect(emptyConfig.newsApiKey).toBe("");
    expect(emptyConfig.newsApiCountry).toBe("us");
    expect(() => validateNewsApiConfig(emptyConfig)).toThrow(/NEWS_API_KEY/);
    expect(() => loadEnvConfig({ NEWSAPI_COUNTRY: "usa" })).toThrow(
      /NEWSAPI_COUNTRY/
    );

    const configured = validateNewsApiConfig(
      loadEnvConfig({
        NEWS_API_KEY: "test-newsapi-key-value",
        NEWSAPI_COUNTRY: "IN",
      })
    );
    expect(configured.newsApiKey).toBe("test-newsapi-key-value");
    expect(configured.newsApiCountry).toBe("in");
  });
});
