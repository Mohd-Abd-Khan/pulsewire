import type { CookieOptions, Response } from "express";
import { EnvConfig, env, getRefreshCookieOptions } from "../config/env";

export const REFRESH_COOKIE_NAME = "pulsewire_refresh";
export const OAUTH_TX_COOKIE_NAME = "pulsewire_oauth_tx";
const OAUTH_TX_COOKIE_MAX_AGE_MS = 5 * 60 * 1000;

export function getRefreshCookieClearOptions(
  config: EnvConfig = env
): CookieOptions {
  const { httpOnly, sameSite, secure, path } = getRefreshCookieOptions(config);
  return {
    httpOnly,
    sameSite,
    secure,
    path,
  };
}

export function setRefreshTokenCookie(
  res: Response,
  rawRefreshToken: string,
  config: EnvConfig = env
): void {
  res.cookie(
    REFRESH_COOKIE_NAME,
    rawRefreshToken,
    getRefreshCookieOptions(config)
  );
}

export function clearRefreshTokenCookie(
  res: Response,
  config: EnvConfig = env
): void {
  res.clearCookie(REFRESH_COOKIE_NAME, getRefreshCookieClearOptions(config));
}

export function getOAuthTxCookieOptions(
  config: EnvConfig = env
): CookieOptions {
  return {
    httpOnly: true,
    sameSite: "lax",
    secure: config.nodeEnv === "production" || config.cookieCrossSite,
    path: "/api/auth/google",
    maxAge: OAUTH_TX_COOKIE_MAX_AGE_MS,
  };
}

export function getOAuthTxCookieClearOptions(
  config: EnvConfig = env
): CookieOptions {
  const { httpOnly, sameSite, secure, path } = getOAuthTxCookieOptions(config);
  return {
    httpOnly,
    sameSite,
    secure,
    path,
  };
}

export function setOAuthTxCookie(
  res: Response,
  signedTransaction: string,
  config: EnvConfig = env
): void {
  res.cookie(
    OAUTH_TX_COOKIE_NAME,
    signedTransaction,
    getOAuthTxCookieOptions(config)
  );
}

export function clearOAuthTxCookie(
  res: Response,
  config: EnvConfig = env
): void {
  res.clearCookie(OAUTH_TX_COOKIE_NAME, getOAuthTxCookieClearOptions(config));
}
