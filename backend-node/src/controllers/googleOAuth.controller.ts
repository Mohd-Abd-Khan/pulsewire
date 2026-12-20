import type { NextFunction, Request, Response } from "express";
import type { Db, MongoClient } from "mongodb";
import { getDatabase } from "../config/database";
import { EnvConfig, loadEnvConfig } from "../config/env";
import { resolveGoogleAccount } from "../services/googleAccount.service";
import {
  completeGoogleOAuthCallback,
  GoogleOAuthClientLike,
  initiateGoogleOAuth,
} from "../services/googleOAuth.service";
import { issueAccessTokenForUser } from "../services/jwt.service";
import { createRefreshSession } from "../services/token.service";
import {
  clearOAuthTxCookie,
  OAUTH_TX_COOKIE_NAME,
  setOAuthTxCookie,
  setRefreshTokenCookie,
} from "../utils/authCookies";

export interface GoogleOAuthControllerDeps {
  db?: Db;
  client?: MongoClient;
  config?: EnvConfig;
  oauthClient?: GoogleOAuthClientLike;
  now?: () => Date;
}

function readSingleQueryParam(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function buildFrontendCallbackUrl(frontendUrl: string): string {
  return `${frontendUrl.replace(/\/+$/, "")}/auth/callback`;
}

export function createGoogleOAuthController(deps?: GoogleOAuthControllerDeps) {
  const getConfig = () => deps?.config ?? loadEnvConfig();
  const getNowDate = () => (deps?.now ? deps.now() : new Date());
  const getNowMs = () => getNowDate().getTime();

  async function googleStart(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = getConfig();
      const redirectTo = readSingleQueryParam(req.query.redirectTo);

      const { authorizationUrl, signedTransaction } = initiateGoogleOAuth(
        { redirectTo },
        {
          config,
          oauthClient: deps?.oauthClient,
          now: getNowMs,
        }
      );

      setOAuthTxCookie(res, signedTransaction, config);
      res.redirect(302, authorizationUrl);
    } catch (err) {
      next(err);
    }
  }

  async function googleCallback(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const config = getConfig();
    try {
      const cookies = req.cookies as Record<string, unknown> | undefined;
      const signedTransaction =
        typeof cookies?.[OAUTH_TX_COOKIE_NAME] === "string"
          ? cookies[OAUTH_TX_COOKIE_NAME]
          : undefined;

      const { identity } = await completeGoogleOAuthCallback(
        {
          signedTransaction,
          code: readSingleQueryParam(req.query.code),
          state: readSingleQueryParam(req.query.state),
          error: readSingleQueryParam(req.query.error),
        },
        {
          config,
          oauthClient: deps?.oauthClient,
          now: getNowMs,
        }
      );

      const db = deps?.db ?? (await getDatabase());
      const user = await resolveGoogleAccount(identity, {
        db,
        client: deps?.client,
        now: getNowDate,
      });

      const refreshSession = await createRefreshSession(
        {
          user,
          userAgent: req.get("user-agent") ?? null,
          ipAddress: req.ip ?? null,
        },
        {
          db,
          client: deps?.client,
          config,
          now: getNowDate,
        }
      );

      // Verify Stage 3 access-token issuance compatibility without placing any token in the redirect URL.
      issueAccessTokenForUser(user, config);

      setRefreshTokenCookie(res, refreshSession.rawRefreshToken, config);
      clearOAuthTxCookie(res, config);
      res.redirect(302, buildFrontendCallbackUrl(config.frontendUrl));
    } catch (err) {
      clearOAuthTxCookie(res, config);
      next(err);
    }
  }

  return {
    googleStart,
    googleCallback,
  };
}
