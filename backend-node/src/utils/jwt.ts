import crypto from "crypto";
import jwt from "jsonwebtoken";
import { EnvConfig, loadEnvConfig, validateAuthConfig } from "../config/env";
import { AppError } from "./AppError";

export interface AccessTokenInput {
  userId: string;
  email: string;
}

export interface VerifiedAccessToken {
  userId: string;
  email: string;
  type: "access";
  iat?: number;
  exp?: number;
}

export interface RefreshTokenInput {
  userId: string;
  familyId: string;
  tokenId?: string;
}

export interface VerifiedRefreshToken {
  userId: string;
  familyId: string;
  tokenId: string;
  type: "refresh";
  iat?: number;
  exp?: number;
}

export function signAccessToken(
  input: AccessTokenInput,
  config: EnvConfig = loadEnvConfig()
): string {
  const authConfig = validateAuthConfig(config);
  if (!input.userId || !input.email) {
    throw new AppError("User ID and email are required to sign access token.", 400);
  }

  return jwt.sign(
    {
      sub: input.userId,
      email: input.email,
      type: "access",
    },
    authConfig.jwtAccessSecret,
    {
      algorithm: "HS256",
      issuer: authConfig.jwtIssuer,
      audience: authConfig.jwtAudience,
      expiresIn: authConfig.jwtAccessExpiresIn as jwt.SignOptions["expiresIn"],
    }
  );
}

export function verifyAccessToken(
  token: string,
  config: EnvConfig = loadEnvConfig()
): VerifiedAccessToken {
  const authConfig = validateAuthConfig(config);
  if (typeof token !== "string" || token.trim().length === 0) {
    throw new AppError("Missing or invalid access token.", 401);
  }

  try {
    const decoded = jwt.verify(token, authConfig.jwtAccessSecret, {
      algorithms: ["HS256"],
      issuer: authConfig.jwtIssuer,
      audience: authConfig.jwtAudience,
    });

    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.type !== "access" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string"
    ) {
      throw new AppError("Invalid access token claims.", 401);
    }

    return {
      userId: decoded.sub,
      email: decoded.email,
      type: "access",
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError("Access token has expired.", 401);
    }
    throw new AppError("Invalid access token.", 401);
  }
}

export function signRefreshToken(
  input: RefreshTokenInput,
  config: EnvConfig = loadEnvConfig()
): string {
  const authConfig = validateAuthConfig(config);
  if (!input.userId || !input.familyId) {
    throw new AppError(
      "User ID and family ID are required to sign refresh token.",
      400
    );
  }

  const jti = input.tokenId ?? crypto.randomUUID();
  const expiresInDays = `${authConfig.jwtRefreshExpiresDays}d` as jwt.SignOptions["expiresIn"];

  return jwt.sign(
    {
      sub: input.userId,
      fid: input.familyId,
      jti,
      type: "refresh",
    },
    authConfig.jwtRefreshSecret,
    {
      algorithm: "HS256",
      issuer: authConfig.jwtIssuer,
      audience: authConfig.jwtAudience,
      expiresIn: expiresInDays,
    }
  );
}

export function verifyRefreshToken(
  token: string,
  config: EnvConfig = loadEnvConfig()
): VerifiedRefreshToken {
  const authConfig = validateAuthConfig(config);
  if (typeof token !== "string" || token.trim().length === 0) {
    throw new AppError("Missing or invalid refresh token.", 401);
  }

  try {
    const decoded = jwt.verify(token, authConfig.jwtRefreshSecret, {
      algorithms: ["HS256"],
      issuer: authConfig.jwtIssuer,
      audience: authConfig.jwtAudience,
    });

    if (
      typeof decoded !== "object" ||
      decoded === null ||
      decoded.type !== "refresh" ||
      typeof decoded.sub !== "string" ||
      typeof decoded.fid !== "string" ||
      typeof decoded.jti !== "string"
    ) {
      throw new AppError("Invalid refresh token claims.", 401);
    }

    return {
      userId: decoded.sub,
      familyId: decoded.fid,
      tokenId: decoded.jti,
      type: "refresh",
      iat: decoded.iat,
      exp: decoded.exp,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (err instanceof jwt.TokenExpiredError) {
      throw new AppError("Refresh token has expired.", 401);
    }
    throw new AppError("Invalid refresh token.", 401);
  }
}

export function hashRefreshToken(rawToken: string): string {
  if (typeof rawToken !== "string" || rawToken.trim().length === 0) {
    throw new AppError("Refresh token is required for hashing.", 400);
  }
  return crypto.createHash("sha256").update(rawToken, "utf8").digest("hex");
}
