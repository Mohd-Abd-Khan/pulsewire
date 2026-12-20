import { z } from "zod";
import { normalizeEmail } from "../models/user.model";
import { AppError } from "../utils/AppError";

const HTML_TAG_RE = /<[^>]+>/g;
const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const SIX_DIGIT_OTP_REGEX = /^\d{6}$/;

function sanitizeName(value: string): string {
  return value.replace(HTML_TAG_RE, "").replace(/\s+/g, " ").trim();
}

const emailField = z
  .string({ error: "A valid email address is required." })
  .transform((val) => normalizeEmail(val))
  .refine((val) => val.length > 0 && val.length <= 254 && EMAIL_REGEX.test(val), {
    message: "Please provide a valid email address.",
  });

export const signupSchema = z
  .object({
    name: z
      .string({ error: "Name is required." })
      .transform(sanitizeName)
      .refine((val) => val.length >= 2 && val.length <= 80, {
        message: "Name must be between 2 and 80 characters.",
      }),
    email: emailField,
    password: z
      .string({ error: "Password is required." })
      .min(8, "Password must be between 8 and 128 characters.")
      .max(128, "Password must be between 8 and 128 characters.")
      .refine((val) => /[A-Za-z]/.test(val) && /\d/.test(val), {
        message: "Password must include at least one letter and one number.",
      }),
  })
  .strict();

export const verifyEmailSchema = z
  .object({
    email: emailField,
    otp: z
      .string({ error: "Verification OTP is required." })
      .transform((val) => val.trim())
      .refine((val) => SIX_DIGIT_OTP_REGEX.test(val), {
        message: "Verification OTP must be a 6-digit numeric code.",
      }),
  })
  .strict();

export const resendOtpSchema = z
  .object({
    email: emailField,
  })
  .strict();

export const loginSchema = z
  .object({
    email: emailField,
    password: z
      .string({ error: "Password is required." })
      .min(1, "Password is required.")
      .max(128, "Invalid email or password."),
  })
  .strict();

export type SignupInput = z.infer<typeof signupSchema>;
export type VerifyEmailInput = z.infer<typeof verifyEmailSchema>;
export type ResendOtpInput = z.infer<typeof resendOtpSchema>;
export type LoginInput = z.infer<typeof loginSchema>;

export function parseAuthPayload<T>(
  schema: z.ZodType<T>,
  payload: unknown
): T {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new AppError("Invalid request payload.", 400);
  }

  const result = schema.safeParse(payload);
  if (!result.success) {
    const firstIssue = result.error.issues[0];
    const message =
      firstIssue?.code === "unrecognized_keys"
        ? "Unexpected fields in request payload."
        : firstIssue?.message || "Invalid request payload.";
    throw new AppError(message, 400);
  }

  return result.data;
}
