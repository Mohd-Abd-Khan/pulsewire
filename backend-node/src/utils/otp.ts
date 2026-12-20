import crypto from "crypto";
import { EnvConfig, loadEnvConfig } from "../config/env";
import { AppError } from "./AppError";

const SIX_DIGIT_OTP_REGEX = /^\d{6}$/;
const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/i;

function resolveOtpHmacSecret(config: EnvConfig): string {
  const secret = config.otpHmacSecret;
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error(
      "Invalid OTP_HMAC_SECRET configuration: must be at least 32 characters."
    );
  }
  return secret;
}

export function generateSixDigitOtp(): string {
  return crypto.randomInt(0, 1_000_000).toString().padStart(6, "0");
}

export function hashOtp(
  email: string,
  otp: string,
  config: EnvConfig = loadEnvConfig()
): string {
  const secret = resolveOtpHmacSecret(config);
  const normalizedEmail = typeof email === "string" ? email.trim().toLowerCase() : "";
  if (!normalizedEmail) {
    throw new AppError("Email is required to hash OTP.", 400);
  }
  if (typeof otp !== "string" || !SIX_DIGIT_OTP_REGEX.test(otp)) {
    throw new AppError("OTP must be a 6-digit numeric code.", 400);
  }

  return crypto
    .createHmac("sha256", secret)
    .update(`${normalizedEmail}:${otp}`, "utf8")
    .digest("hex");
}

export function verifyOtpHash(
  email: string,
  otp: string,
  expectedHash: string,
  config: EnvConfig = loadEnvConfig()
): boolean {
  const secret = resolveOtpHmacSecret(config);
  if (
    typeof email !== "string" ||
    typeof otp !== "string" ||
    typeof expectedHash !== "string" ||
    email.trim().length === 0 ||
    !SIX_DIGIT_OTP_REGEX.test(otp) ||
    !SHA256_HEX_REGEX.test(expectedHash)
  ) {
    return false;
  }

  const actualHex = crypto
    .createHmac("sha256", secret)
    .update(`${email.trim().toLowerCase()}:${otp}`, "utf8")
    .digest("hex");

  const actualBuf = Buffer.from(actualHex, "hex");
  const expectedBuf = Buffer.from(expectedHash, "hex");
  if (actualBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

export function getOtpExpiryDate(
  now: Date = new Date(),
  config: EnvConfig = loadEnvConfig()
): Date {
  return new Date(now.getTime() + config.otpExpiryMinutes * 60 * 1000);
}

export function isOtpExpired(expiresAt: Date, now: Date = new Date()): boolean {
  return expiresAt.getTime() <= now.getTime();
}

export function hasExceededOtpAttempts(
  attemptCount: number,
  maxAttempts?: number,
  config: EnvConfig = loadEnvConfig()
): boolean {
  const limit = maxAttempts ?? config.otpMaxAttempts;
  return attemptCount >= limit;
}

export function getResendCooldownRemainingSeconds(
  lastSentAt: Date,
  now: Date = new Date(),
  config: EnvConfig = loadEnvConfig()
): number {
  const cooldownMs = config.otpResendCooldownSeconds * 1000;
  const elapsedMs = now.getTime() - lastSentAt.getTime();
  if (elapsedMs >= cooldownMs) {
    return 0;
  }
  return Math.ceil((cooldownMs - elapsedMs) / 1000);
}
