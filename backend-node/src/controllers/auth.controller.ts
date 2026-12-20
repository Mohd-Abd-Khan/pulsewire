import type { NextFunction, Request, Response } from "express";
import type { Db, MongoClient } from "mongodb";
import { getDatabase } from "../config/database";
import { EnvConfig, loadEnvConfig } from "../config/env";
import {
  createUser,
  findUserByEmail,
  updateUserById,
} from "../repositories/user.repository";
import { issueAccessTokenForUser } from "../services/jwt.service";
import {
  assertCanIssueVerificationOtp,
  issueAndSendVerificationOtp,
  verifyEmailWithOtp,
} from "../services/otp.service";
import {
  clearRefreshSessionCookie,
  createRefreshSession,
  revokeFamilyByPresentedRefreshToken,
  rotateRefreshToken,
} from "../services/token.service";
import { AppError } from "../utils/AppError";
import {
  REFRESH_COOKIE_NAME,
  setRefreshTokenCookie,
} from "../utils/authCookies";
import { comparePassword, hashPassword } from "../utils/password";
import {
  loginSchema,
  parseAuthPayload,
  resendOtpSchema,
  signupSchema,
  verifyEmailSchema,
} from "../validators/auth.validators";

export interface AuthControllerDeps {
  db?: Db;
  client?: MongoClient;
  config?: EnvConfig;
  fetchFn?: typeof fetch;
  now?: () => Date;
  generateOtp?: () => string;
}

export function createAuthController(deps?: AuthControllerDeps) {
  const getConfig = () => deps?.config ?? loadEnvConfig();
  const getNow = () => (deps?.now ? deps.now() : new Date());

  async function signup(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = getConfig();
      const input = parseAuthPayload(signupSchema, req.body);
      const db = deps?.db ?? (await getDatabase());

      const existingUser = await findUserByEmail(input.email, { db });
      if (existingUser && existingUser.isEmailVerified) {
        throw new AppError("An account with this email already exists.", 409);
      }

      let targetUser = existingUser;
      let isResend = false;

      if (existingUser && !existingUser.isEmailVerified) {
        await assertCanIssueVerificationOtp(existingUser._id.toHexString(), {
          ...deps,
          db,
          config,
          now: getNow,
        });
        const passwordHash = await hashPassword(input.password);
        const updated = await updateUserById(
          existingUser._id,
          { name: input.name, passwordHash },
          { db }
        );
        if (!updated) {
          throw new AppError("Unable to update pending account.", 500, false);
        }
        targetUser = updated;
        isResend = true;
      } else {
        const passwordHash = await hashPassword(input.password);
        targetUser = await createUser(
          {
            email: input.email,
            name: input.name,
            avatarUrl: null,
            passwordHash,
            authProviders: ["local"],
            googleId: null,
            isEmailVerified: false,
          },
          { db }
        );
      }

      const otpResult = await issueAndSendVerificationOtp(
        targetUser,
        { isResend },
        { ...deps, db, config, now: getNow }
      );

      res.status(201).json({
        message:
          "Account created. Please verify your email using the 6-digit OTP sent to your inbox.",
        requiresVerification: true,
        email: targetUser.email,
        otpExpiresInSeconds: otpResult.otpExpiresInSeconds,
        resendCooldownSeconds: otpResult.resendCooldownSeconds,
      });
    } catch (err) {
      next(err);
    }
  }

  async function verifyEmail(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = getConfig();
      const input = parseAuthPayload(verifyEmailSchema, req.body);
      const db = deps?.db ?? (await getDatabase());

      const verifiedUser = await verifyEmailWithOtp(input.email, input.otp, {
        ...deps,
        db,
        config,
        now: getNow,
      });

      const refreshSession = await createRefreshSession(
        {
          user: verifiedUser,
          userAgent: req.get("user-agent") ?? null,
          ipAddress: req.ip ?? null,
        },
        { ...deps, db, config, now: getNow }
      );

      const issued = issueAccessTokenForUser(verifiedUser, config);
      setRefreshTokenCookie(res, refreshSession.rawRefreshToken, config);

      res.status(200).json({
        message: "Email verified successfully.",
        accessToken: issued.accessToken,
        expiresIn: issued.expiresIn,
        user: issued.user,
      });
    } catch (err) {
      next(err);
    }
  }

  async function resendOtp(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = getConfig();
      const input = parseAuthPayload(resendOtpSchema, req.body);
      const db = deps?.db ?? (await getDatabase());

      const user = await findUserByEmail(input.email, { db });
      if (!user || user.isEmailVerified) {
        res.status(200).json({
          message:
            "If an unverified account exists for this email, a new verification code has been sent.",
          otpExpiresInSeconds: config.otpExpiryMinutes * 60,
          resendCooldownSeconds: config.otpResendCooldownSeconds,
        });
        return;
      }

      const otpResult = await issueAndSendVerificationOtp(
        user,
        { isResend: true },
        { ...deps, db, config, now: getNow }
      );

      res.status(200).json({
        message: "Verification OTP sent.",
        otpExpiresInSeconds: otpResult.otpExpiresInSeconds,
        resendCooldownSeconds: otpResult.resendCooldownSeconds,
      });
    } catch (err) {
      next(err);
    }
  }

  async function login(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const config = getConfig();
      const now = getNow();
      const input = parseAuthPayload(loginSchema, req.body);
      const db = deps?.db ?? (await getDatabase());

      const user = await findUserByEmail(input.email, { db });
      if (!user || !user.passwordHash) {
        throw new AppError("Invalid email or password.", 401);
      }

      const matches = await comparePassword(input.password, user.passwordHash);
      if (!matches) {
        throw new AppError("Invalid email or password.", 401);
      }

      if (!user.isEmailVerified) {
        throw new AppError(
          "Email is not verified. Please verify your email before logging in.",
          403
        );
      }

      const updatedUser =
        (await updateUserById(user._id, { lastLoginAt: now }, { db })) ?? user;

      const refreshSession = await createRefreshSession(
        {
          user: updatedUser,
          userAgent: req.get("user-agent") ?? null,
          ipAddress: req.ip ?? null,
        },
        { ...deps, db, config, now: getNow }
      );

      const issued = issueAccessTokenForUser(updatedUser, config);
      setRefreshTokenCookie(res, refreshSession.rawRefreshToken, config);

      res.status(200).json({
        accessToken: issued.accessToken,
        expiresIn: issued.expiresIn,
        user: issued.user,
      });
    } catch (err) {
      next(err);
    }
  }

  async function refresh(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const config = getConfig();
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      if (
        typeof rawRefreshToken !== "string" ||
        rawRefreshToken.trim().length === 0
      ) {
        clearRefreshSessionCookie(res, config);
        throw new AppError("Refresh token is missing.", 401);
      }

      const rotated = await rotateRefreshToken(
        {
          rawRefreshToken,
          userAgent: req.get("user-agent") ?? null,
          ipAddress: req.ip ?? null,
        },
        { ...deps, config, now: getNow }
      );

      setRefreshTokenCookie(res, rotated.rawRefreshToken, config);
      res.status(200).json({
        accessToken: rotated.accessToken,
        expiresIn: rotated.expiresIn,
      });
    } catch (err) {
      if (err instanceof AppError && err.statusCode === 401) {
        clearRefreshSessionCookie(res, config);
      }
      next(err);
    }
  }

  async function logout(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    const config = getConfig();
    try {
      const rawRefreshToken = req.cookies?.[REFRESH_COOKIE_NAME];
      await revokeFamilyByPresentedRefreshToken(
        rawRefreshToken,
        "logout",
        { ...deps, config, now: getNow }
      );
      clearRefreshSessionCookie(res, config);
      res.status(200).json({
        message: "Logged out successfully.",
      });
    } catch (err) {
      clearRefreshSessionCookie(res, config);
      next(err);
    }
  }

  return {
    signup,
    verifyEmail,
    resendOtp,
    login,
    refresh,
    logout,
  };
}
