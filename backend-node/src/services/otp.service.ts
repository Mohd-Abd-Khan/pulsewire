import type { ClientSession, Db, MongoClient } from "mongodb";
import { getDatabase, getMongoClient } from "../config/database";
import { EnvConfig, loadEnvConfig } from "../config/env";
import { normalizeEmail, UserDocument } from "../models/user.model";
import {
  acquireOtpSendReservation,
  commitSentOtp,
  deleteOtpById,
  findOtpByEmailAndPurpose,
  findOtpByUserAndPurpose,
  incrementOtpAttemptCount,
  releaseOtpSendReservation,
} from "../repositories/otp.repository";
import { updateUserById } from "../repositories/user.repository";
import { AppError } from "../utils/AppError";
import {
  generateSixDigitOtp,
  getOtpExpiryDate,
  getResendCooldownRemainingSeconds,
  hashOtp,
  hasExceededOtpAttempts,
  isOtpExpired,
  verifyOtpHash,
} from "../utils/otp";
import { sendVerificationOtpEmail } from "./brevo.service";

export const MAX_OTP_RESENDS_PER_HOUR = 5;
const ONE_HOUR_MS = 60 * 60 * 1000;
const IN_FLIGHT_LOCK_MS = 15 * 1000;

export interface OtpServiceDeps {
  db?: Db;
  client?: MongoClient;
  config?: EnvConfig;
  fetchFn?: typeof fetch;
  now?: () => Date;
  generateOtp?: () => string;
}

export interface IssueOtpResult {
  otpExpiresInSeconds: number;
  resendCooldownSeconds: number;
}

type VerifyTxOutcome =
  | { status: "not_found" }
  | { status: "expired" }
  | { status: "max_attempts" }
  | { status: "mismatch" }
  | { status: "user_not_found" }
  | { status: "verified"; user: UserDocument };

function isTransactionUnsupportedError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  const code = (err as { code?: number }).code;
  const message = (err as { message?: string }).message ?? "";
  return (
    code === 20 ||
    message.includes("Transaction numbers are only allowed") ||
    message.includes("transactions are not supported")
  );
}

async function runInTransaction<T>(
  deps: OtpServiceDeps | undefined,
  work: (db: Db, session: ClientSession) => Promise<T>
): Promise<T> {
  const client = deps?.client ?? (await getMongoClient());
  const db = deps?.db ?? (await getDatabase());
  const session = client.startSession();

  try {
    return await session.withTransaction(async () => work(db, session));
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (isTransactionUnsupportedError(err)) {
      throw new AppError(
        "Database transactions are required for email verification and are currently unavailable.",
        503,
        false
      );
    }
    throw new AppError(
      "Unable to complete email verification right now.",
      503,
      false
    );
  } finally {
    await session.endSession();
  }
}

/**
 * Ensures cooldown & hourly limits pass before acquiring an atomic send lock.
 * Used before modifying an unverified user or initiating OTP email delivery.
 */
export async function assertCanIssueVerificationOtp(
  userId: string,
  deps?: OtpServiceDeps
): Promise<void> {
  const config = deps?.config ?? loadEnvConfig();
  const now = deps?.now ? deps.now() : new Date();
  const db = deps?.db ?? (await getDatabase());

  const existing = await findOtpByUserAndPurpose(
    userId,
    "email_verification",
    { db }
  );
  if (!existing || existing.otpHash === "") {
    if (
      existing?.pendingSendLockUntil &&
      existing.pendingSendLockUntil.getTime() > now.getTime()
    ) {
      throw new AppError(
        "A verification email request is already in progress. Please wait.",
        429
      );
    }
    return;
  }

  if (
    existing.pendingSendLockUntil &&
    existing.pendingSendLockUntil.getTime() > now.getTime()
  ) {
    throw new AppError(
      "A verification email request is already in progress. Please wait.",
      429
    );
  }

  const cooldownRemaining = getResendCooldownRemainingSeconds(
    existing.lastSentAt,
    now,
    config
  );
  if (cooldownRemaining > 0) {
    throw new AppError(
      `Please wait ${cooldownRemaining} seconds before requesting another verification code.`,
      429
    );
  }

  const windowStart = existing.resendWindowStart ?? existing.createdAt;
  const withinHourWindow =
    now.getTime() - windowStart.getTime() < ONE_HOUR_MS;
  if (withinHourWindow && existing.resendCount >= MAX_OTP_RESENDS_PER_HOUR) {
    throw new AppError(
      "Maximum hourly verification email limit reached. Please try again later.",
      429
    );
  }
}

/**
 * Issues and emails a 6-digit verification OTP safely:
 * - Acquires an atomic in-flight reservation without destroying any prior valid OTP.
 * - Sends email via Brevo before committing the new hash, cooldown, or resend count.
 * - On Brevo failure, releases the reservation so previous OTP, cooldown, and hourly allowance stay intact.
 */
export async function issueAndSendVerificationOtp(
  user: UserDocument,
  options: { isResend: boolean },
  deps?: OtpServiceDeps
): Promise<IssueOtpResult> {
  const config = deps?.config ?? loadEnvConfig();
  const now = deps?.now ? deps.now() : new Date();
  const db = deps?.db ?? (await getDatabase());
  const userId = user._id.toHexString();
  const normalizedEmail = normalizeEmail(user.email);

  await assertCanIssueVerificationOtp(userId, deps);

  const otpGenerator = deps?.generateOtp ?? generateSixDigitOtp;
  const rawOtp = otpGenerator();
  const otpHash = hashOtp(normalizedEmail, rawOtp, config);

  const cooldownCutoff = new Date(
    now.getTime() - config.otpResendCooldownSeconds * 1000
  );
  const oneHourAgo = new Date(now.getTime() - ONE_HOUR_MS);
  const lockUntil = new Date(now.getTime() + IN_FLIGHT_LOCK_MS);

  const reservation = await acquireOtpSendReservation(
    {
      userId,
      email: normalizedEmail,
      purpose: "email_verification",
      maxAttempts: config.otpMaxAttempts,
      now,
      cooldownCutoff,
      oneHourAgo,
      maxResendsPerHour: MAX_OTP_RESENDS_PER_HOUR,
      lockUntil,
    },
    { db }
  );

  if (!reservation) {
    throw new AppError(
      "Please wait before requesting another verification code.",
      429
    );
  }

  try {
    await sendVerificationOtpEmail(
      {
        email: normalizedEmail,
        name: user.name,
        otp: rawOtp,
        expiryMinutes: config.otpExpiryMinutes,
      },
      { config, fetchFn: deps?.fetchFn }
    );
  } catch (err) {
    await releaseOtpSendReservation(
      userId,
      reservation.isPlaceholder,
      "email_verification",
      { db }
    );
    throw err;
  }

  const prev = reservation.doc;
  const prevWindowStart = prev.resendWindowStart ?? prev.createdAt;
  const windowExpired =
    now.getTime() - prevWindowStart.getTime() >= ONE_HOUR_MS;

  let nextResendCount = 0;
  let nextWindowStart = now;

  if (!reservation.isPlaceholder) {
    if (windowExpired) {
      nextResendCount = options.isResend ? 1 : 0;
      nextWindowStart = now;
    } else {
      nextResendCount = options.isResend
        ? prev.resendCount + 1
        : prev.resendCount;
      nextWindowStart = prevWindowStart;
    }
  }

  await commitSentOtp(
    {
      userId,
      email: normalizedEmail,
      purpose: "email_verification",
      otpHash,
      maxAttempts: config.otpMaxAttempts,
      lastSentAt: now,
      expiresAt: getOtpExpiryDate(now, config),
      resendCount: nextResendCount,
      resendWindowStart: nextWindowStart,
    },
    { db }
  );

  return {
    otpExpiresInSeconds: config.otpExpiryMinutes * 60,
    resendCooldownSeconds: config.otpResendCooldownSeconds,
  };
}

/**
 * Verifies a 6-digit OTP and activates the user account inside a MongoDB transaction.
 */
export async function verifyEmailWithOtp(
  email: string,
  otp: string,
  deps?: OtpServiceDeps
): Promise<UserDocument> {
  const config = deps?.config ?? loadEnvConfig();
  const now = deps?.now ? deps.now() : new Date();
  const db = deps?.db ?? (await getDatabase());
  const normalizedEmail = normalizeEmail(email);

  const otpDoc = await findOtpByEmailAndPurpose(
    normalizedEmail,
    "email_verification",
    { db }
  );
  if (!otpDoc || !otpDoc.otpHash) {
    throw new AppError(
      "No pending verification OTP found for this email.",
      404
    );
  }

  if (isOtpExpired(otpDoc.expiresAt, now)) {
    throw new AppError(
      "Verification OTP has expired. Please request a new code.",
      400
    );
  }

  if (hasExceededOtpAttempts(otpDoc.attemptCount, otpDoc.maxAttempts, config)) {
    throw new AppError(
      "Maximum verification attempts exceeded. Please request a new OTP.",
      429
    );
  }

  if (!verifyOtpHash(normalizedEmail, otp, otpDoc.otpHash, config)) {
    const updatedOtp = await incrementOtpAttemptCount(
      otpDoc._id,
      otpDoc.maxAttempts,
      now,
      { db }
    );
    if (
      !updatedOtp ||
      hasExceededOtpAttempts(
        updatedOtp.attemptCount,
        updatedOtp.maxAttempts,
        config
      )
    ) {
      throw new AppError(
        "Maximum verification attempts exceeded. Please request a new OTP.",
        429
      );
    }
    throw new AppError("Invalid verification OTP.", 400);
  }

  const outcome = await runInTransaction<VerifyTxOutcome>(
    deps,
    async (txDb, session) => {
      const freshOtp = await findOtpByEmailAndPurpose(
        normalizedEmail,
        "email_verification",
        { db: txDb, session }
      );
      if (!freshOtp || !freshOtp.otpHash) {
        return { status: "not_found" };
      }
      if (isOtpExpired(freshOtp.expiresAt, now)) {
        return { status: "expired" };
      }
      if (
        hasExceededOtpAttempts(
          freshOtp.attemptCount,
          freshOtp.maxAttempts,
          config
        )
      ) {
        return { status: "max_attempts" };
      }
      if (!verifyOtpHash(normalizedEmail, otp, freshOtp.otpHash, config)) {
        return { status: "mismatch" };
      }

      const deleted = await deleteOtpById(freshOtp._id, {
        db: txDb,
        session,
      });
      if (!deleted) {
        return { status: "not_found" };
      }

      const updatedUser = await updateUserById(
        freshOtp.userId,
        {
          isEmailVerified: true,
          lastLoginAt: now,
        },
        { db: txDb, session }
      );
      if (!updatedUser) {
        return { status: "user_not_found" };
      }

      return { status: "verified", user: updatedUser };
    }
  );

  if (outcome.status === "not_found" || outcome.status === "user_not_found") {
    throw new AppError(
      "No pending verification OTP found for this email.",
      404
    );
  }
  if (outcome.status === "expired") {
    throw new AppError(
      "Verification OTP has expired. Please request a new code.",
      400
    );
  }
  if (outcome.status === "max_attempts") {
    throw new AppError(
      "Maximum verification attempts exceeded. Please request a new OTP.",
      429
    );
  }
  if (outcome.status === "mismatch") {
    throw new AppError("Invalid verification OTP.", 400);
  }

  return outcome.user;
}
