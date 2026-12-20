import crypto from "crypto";
import type { Response } from "express";
import { loadEnvConfig } from "../src/config/env";
import {
  clearRefreshTokenCookie,
  getOAuthTxCookieClearOptions,
  getOAuthTxCookieOptions,
  getRefreshCookieClearOptions,
  REFRESH_COOKIE_NAME,
  setRefreshTokenCookie,
} from "../src/utils/authCookies";
import {
  generateOAuthNonce,
  generateOAuthState,
  generatePkcePair,
  signOAuthTransaction,
  validateRelativeRedirectPath,
  verifyOAuthStateMatch,
  verifyOAuthTransaction,
} from "../src/utils/oauth";

describe("Google OAuth Security Utilities & Cookie Helpers", () => {
  const validConfig = loadEnvConfig({
    NODE_ENV: "development",
    OAUTH_TX_SECRET: "oauth-tx-secret-minimum-32-characters-01",
    JWT_REFRESH_EXPIRES_DAYS: "7",
  });

  it("generates high-entropy OAuth state, nonce, and verifies state safely", () => {
    const state1 = generateOAuthState();
    const state2 = generateOAuthState();
    const nonce = generateOAuthNonce();

    expect(state1.length).toBeGreaterThanOrEqual(40);
    expect(state1).not.toBe(state2);
    expect(nonce.length).toBeGreaterThanOrEqual(40);
    expect(verifyOAuthStateMatch(state1, state1)).toBe(true);
    expect(verifyOAuthStateMatch(state1, state2)).toBe(false);
    expect(verifyOAuthStateMatch(state1, "")).toBe(false);
  });

  it("generates valid RFC 7636 PKCE verifier and S256 challenge", () => {
    const pkce = generatePkcePair();

    expect(pkce.codeChallengeMethod).toBe("S256");
    expect(pkce.codeVerifier.length).toBeGreaterThanOrEqual(43);
    expect(pkce.codeVerifier.length).toBeLessThanOrEqual(128);

    const expectedChallenge = crypto
      .createHash("sha256")
      .update(pkce.codeVerifier, "ascii")
      .digest("base64url");
    expect(pkce.codeChallenge).toBe(expectedChallenge);
  });

  it("signs, verifies, and expires OAuth transaction payloads safely", () => {
    const now = 1_765_000_000_000;
    const tx = {
      state: generateOAuthState(),
      nonce: generateOAuthNonce(),
      codeVerifier: generatePkcePair().codeVerifier,
      redirectTo: "/discover",
      issuedAt: now,
    };

    const signed = signOAuthTransaction(tx, validConfig);
    expect(verifyOAuthTransaction(signed, validConfig, now + 60_000)).toEqual(
      tx
    );
    expect(
      verifyOAuthTransaction(`${signed}tamper`, validConfig, now + 60_000)
    ).toBeNull();
    expect(
      verifyOAuthTransaction(signed, validConfig, now + 6 * 60_000)
    ).toBeNull();
  });

  it("sanitizes relative redirect paths to prevent open redirects", () => {
    expect(validateRelativeRedirectPath("/discover")).toBe("/discover");
    expect(validateRelativeRedirectPath("//evil.com")).toBe("/");
    expect(validateRelativeRedirectPath("https://evil.com")).toBe("/");
    expect(validateRelativeRedirectPath(undefined)).toBe("/");
  });

  it("sets and clears refresh cookies with matching approved options", () => {
    const cookieMock = jest.fn();
    const clearCookieMock = jest.fn();
    const mockRes = {
      cookie: cookieMock,
      clearCookie: clearCookieMock,
    } as unknown as Response;

    setRefreshTokenCookie(mockRes, "raw-refresh-token", validConfig);
    expect(cookieMock).toHaveBeenCalledWith(REFRESH_COOKIE_NAME, "raw-refresh-token", {
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/api/auth",
      maxAge: 7 * 24 * 60 * 60 * 1000,
    });

    clearRefreshTokenCookie(mockRes, validConfig);
    expect(clearCookieMock).toHaveBeenCalledWith(
      REFRESH_COOKIE_NAME,
      getRefreshCookieClearOptions(validConfig)
    );
    expect(getRefreshCookieClearOptions(validConfig)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: false,
      path: "/api/auth",
    });

    const prodConfig = loadEnvConfig({ NODE_ENV: "production" });
    expect(getRefreshCookieClearOptions(prodConfig).secure).toBe(true);
    expect(getOAuthTxCookieOptions(prodConfig).secure).toBe(true);
    expect(getOAuthTxCookieClearOptions(prodConfig)).toEqual({
      httpOnly: true,
      sameSite: "lax",
      secure: true,
      path: "/api/auth/google",
    });
  });
});
