import { loadEnvConfig } from "../src/config/env";
import { AppError } from "../src/utils/AppError";
import {
  generateSixDigitOtp,
  getOtpExpiryDate,
  getResendCooldownRemainingSeconds,
  hashOtp,
  hasExceededOtpAttempts,
  isOtpExpired,
  verifyOtpHash,
} from "../src/utils/otp";

describe("Email OTP Utilities", () => {
  const validConfig = loadEnvConfig({
    OTP_HMAC_SECRET: "otp-hmac-secret-minimum-32-characters-01",
    OTP_EXPIRY_MINUTES: "5",
    OTP_RESEND_COOLDOWN_SECONDS: "60",
    OTP_MAX_ATTEMPTS: "5",
  });

  it("generates 6-digit numeric OTPs", () => {
    for (let i = 0; i < 25; i += 1) {
      const otp = generateSixDigitOtp();
      expect(otp).toMatch(/^\d{6}$/);
    }
  });

  it("hashes OTP with HMAC-SHA256 and verifies matching email and OTP", () => {
    const otp = "042918";
    const hash = hashOtp("User@Example.com", otp, validConfig);

    expect(hash).toMatch(/^[0-9a-f]{64}$/);
    expect(verifyOtpHash("user@example.com", otp, hash, validConfig)).toBe(
      true
    );
    expect(verifyOtpHash("USER@example.com", otp, hash, validConfig)).toBe(
      true
    );
  });

  it("rejects incorrect OTP, mismatched email, or malformed inputs", () => {
    const hash = hashOtp("user@example.com", "123456", validConfig);

    expect(verifyOtpHash("user@example.com", "654321", hash, validConfig)).toBe(
      false
    );
    expect(
      verifyOtpHash("other@example.com", "123456", hash, validConfig)
    ).toBe(false);
    expect(verifyOtpHash("user@example.com", "12345", hash, validConfig)).toBe(
      false
    );
    expect(
      verifyOtpHash("user@example.com", "123456", "bad-hash", validConfig)
    ).toBe(false);
    expect(() => hashOtp("user@example.com", "12ab56", validConfig)).toThrow(
      AppError
    );
  });

  it("rejects missing or short OTP_HMAC_SECRET without leaking it", () => {
    const weakSecret = "short-otp-secret";
    const weakConfig = loadEnvConfig({ OTP_HMAC_SECRET: weakSecret });

    let msg = "";
    try {
      hashOtp("user@example.com", "123456", weakConfig);
    } catch (err) {
      msg = (err as Error).message;
    }
    expect(msg).toMatch(/OTP_HMAC_SECRET/);
    expect(msg).not.toContain(weakSecret);
  });

  it("evaluates OTP 5-minute expiry, 5-attempt limit, and 60s cooldown deterministically", () => {
    const t0 = new Date("2026-12-05T10:00:00.000Z");
    const expiresAt = getOtpExpiryDate(t0, validConfig);

    expect(expiresAt.toISOString()).toBe("2026-12-05T10:05:00.000Z");
    expect(isOtpExpired(expiresAt, new Date("2026-12-05T10:04:59.000Z"))).toBe(
      false
    );
    expect(isOtpExpired(expiresAt, new Date("2026-12-05T10:05:00.000Z"))).toBe(
      true
    );

    expect(hasExceededOtpAttempts(4, undefined, validConfig)).toBe(false);
    expect(hasExceededOtpAttempts(5, undefined, validConfig)).toBe(true);

    expect(
      getResendCooldownRemainingSeconds(
        t0,
        new Date("2026-12-05T10:00:45.000Z"),
        validConfig
      )
    ).toBe(15);
    expect(
      getResendCooldownRemainingSeconds(
        t0,
        new Date("2026-12-05T10:01:00.000Z"),
        validConfig
      )
    ).toBe(0);
  });
});
