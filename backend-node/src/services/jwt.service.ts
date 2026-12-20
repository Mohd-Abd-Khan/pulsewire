import type { Db } from "mongodb";
import { EnvConfig, loadEnvConfig } from "../config/env";
import { PublicUser, toPublicUser, UserDocument } from "../models/user.model";
import { findUserById } from "../repositories/user.repository";
import { AppError } from "../utils/AppError";
import { signAccessToken, verifyAccessToken } from "../utils/jwt";

export interface IssuedAccessTokenResult {
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
}

export interface JwtServiceDeps {
  db?: Db;
  config?: EnvConfig;
  missingUserStatus?: 401 | 404;
}

export function parseDurationToSeconds(duration: string): number {
  const match = /^(\d+)([smhd])$/.exec(duration.trim());
  if (!match) {
    return 900;
  }
  const amount = Number(match[1]);
  const unit = match[2];
  const multipliers: Record<string, number> = {
    s: 1,
    m: 60,
    h: 3600,
    d: 86400,
  };
  return amount * (multipliers[unit] ?? 60);
}

export function isUserEligibleToAuthenticate(user: UserDocument): boolean {
  return user.isEmailVerified === true;
}

export function issueAccessTokenForUser(
  user: UserDocument,
  config: EnvConfig = loadEnvConfig()
): IssuedAccessTokenResult {
  if (!isUserEligibleToAuthenticate(user)) {
    throw new AppError(
      "Email is not verified. Please verify your email before authenticating.",
      403
    );
  }

  const accessToken = signAccessToken(
    {
      userId: user._id.toHexString(),
      email: user.email,
    },
    config
  );

  return {
    accessToken,
    expiresIn: parseDurationToSeconds(config.jwtAccessExpiresIn),
    user: toPublicUser(user),
  };
}

export async function authenticateAccessToken(
  token: string,
  deps?: JwtServiceDeps
): Promise<PublicUser> {
  const config = deps?.config ?? loadEnvConfig();
  const verified = verifyAccessToken(token, config);

  let user: UserDocument | null;
  try {
    user = await findUserById(verified.userId, { db: deps?.db });
  } catch {
    throw new AppError("Database service is currently unavailable.", 503, false);
  }

  if (!user) {
    if (deps?.missingUserStatus === 404) {
      throw new AppError("Authenticated user no longer exists.", 404);
    }
    throw new AppError("Invalid or expired authentication credentials.", 401);
  }

  if (!isUserEligibleToAuthenticate(user)) {
    throw new AppError("Invalid or expired authentication credentials.", 401);
  }

  return toPublicUser(user);
}
