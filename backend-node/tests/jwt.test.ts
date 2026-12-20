import jwt from "jsonwebtoken";
import { loadEnvConfig } from "../src/config/env";
import { AppError } from "../src/utils/AppError";
import {
  hashRefreshToken,
  signAccessToken,
  signRefreshToken,
  verifyAccessToken,
  verifyRefreshToken,
} from "../src/utils/jwt";

describe("JWT Utilities", () => {
  const validConfig = loadEnvConfig({
    JWT_ACCESS_SECRET: "access-secret-minimum-32-characters-long-01",
    JWT_REFRESH_SECRET: "refresh-secret-minimum-32-characters-long-02",
    JWT_ISSUER: "pulsewire-api",
    JWT_AUDIENCE: "pulsewire-client",
    JWT_ACCESS_EXPIRES_IN: "15m",
    JWT_REFRESH_EXPIRES_DAYS: "7",
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it("signs and verifies access tokens with approved claims", () => {
    const token = signAccessToken(
      { userId: "6751abc1234567890abcdef1", email: "user@example.com" },
      validConfig
    );

    const verified = verifyAccessToken(token, validConfig);
    expect(verified.userId).toBe("6751abc1234567890abcdef1");
    expect(verified.email).toBe("user@example.com");
    expect(verified.type).toBe("access");
    expect(verified.exp).toBeDefined();
    expect(verified.iat).toBeDefined();
  });

  it("signs, verifies, and hashes refresh tokens with familyId and tokenId", () => {
    const rawRefresh = signRefreshToken(
      {
        userId: "6751abc1234567890abcdef1",
        familyId: "family-uuid-01",
        tokenId: "token-uuid-01",
      },
      validConfig
    );

    const verified = verifyRefreshToken(rawRefresh, validConfig);
    expect(verified.userId).toBe("6751abc1234567890abcdef1");
    expect(verified.familyId).toBe("family-uuid-01");
    expect(verified.tokenId).toBe("token-uuid-01");
    expect(verified.type).toBe("refresh");

    const hash1 = hashRefreshToken(rawRefresh);
    const hash2 = hashRefreshToken(rawRefresh);
    expect(hash1).toMatch(/^[0-9a-f]{64}$/);
    expect(hash1).toBe(hash2);
  });

  it("rejects expired access and refresh tokens using deterministic timers", () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date("2026-12-05T10:00:00.000Z"));

    const access = signAccessToken(
      { userId: "user-1", email: "u@example.com" },
      validConfig
    );
    const refresh = signRefreshToken(
      { userId: "user-1", familyId: "fam-1" },
      validConfig
    );

    // Advance 16 minutes -> access expired, refresh still valid
    jest.advanceTimersByTime(16 * 60 * 1000);
    expect(() => verifyAccessToken(access, validConfig)).toThrow(AppError);
    expect(() => verifyRefreshToken(refresh, validConfig)).not.toThrow();

    // Advance past 7 days -> refresh expired
    jest.advanceTimersByTime(7 * 24 * 60 * 60 * 1000);
    expect(() => verifyRefreshToken(refresh, validConfig)).toThrow(AppError);
  });

  it("rejects invalid, tampered, wrong-secret, wrong-issuer, and cross-type tokens", () => {
    const access = signAccessToken(
      { userId: "user-1", email: "u@example.com" },
      validConfig
    );
    const refresh = signRefreshToken(
      { userId: "user-1", familyId: "fam-1" },
      validConfig
    );

    const wrongSecretConfig = loadEnvConfig({
      JWT_ACCESS_SECRET: "different-access-secret-at-least-32-chars",
      JWT_REFRESH_SECRET: "different-refresh-secret-at-least-32-chars",
    });

    expect(() => verifyAccessToken("not.a.jwt", validConfig)).toThrow(AppError);
    expect(() => verifyAccessToken(`${access}tamper`, validConfig)).toThrow(
      AppError
    );
    expect(() => verifyAccessToken(access, wrongSecretConfig)).toThrow(
      AppError
    );
    expect(() => verifyRefreshToken(refresh, wrongSecretConfig)).toThrow(
      AppError
    );

    // Cross-token usage rejected
    expect(() => verifyRefreshToken(access, validConfig)).toThrow(AppError);
    expect(() => verifyAccessToken(refresh, validConfig)).toThrow(AppError);

    // Wrong issuer/audience rejected
    const wrongIssToken = jwt.sign(
      { sub: "user-1", email: "u@example.com", type: "access" },
      validConfig.jwtAccessSecret,
      { issuer: "other-issuer", audience: validConfig.jwtAudience }
    );
    expect(() => verifyAccessToken(wrongIssToken, validConfig)).toThrow(
      AppError
    );
  });

  it("rejects missing or weak JWT secrets without exposing secret values", () => {
    const missingConfig = loadEnvConfig({});
    expect(() =>
      signAccessToken({ userId: "u1", email: "u@example.com" }, missingConfig)
    ).toThrow(/JWT_ACCESS_SECRET/);

    const weakSecret = "weak-secret-123";
    const weakConfig = loadEnvConfig({
      JWT_ACCESS_SECRET: weakSecret,
      JWT_REFRESH_SECRET: weakSecret,
    });

    let errMessage = "";
    try {
      signRefreshToken({ userId: "u1", familyId: "f1" }, weakConfig);
    } catch (err) {
      errMessage = (err as Error).message;
    }
    expect(errMessage).toMatch(/32/);
    expect(errMessage).not.toContain(weakSecret);
  });
});
