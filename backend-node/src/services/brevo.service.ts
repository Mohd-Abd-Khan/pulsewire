import { EnvConfig, loadEnvConfig, validateBrevoConfig } from "../config/env";
import { AppError } from "../utils/AppError";

export const BREVO_SMTP_EMAIL_URL = "https://api.brevo.com/v3/smtp/email";
export const BREVO_TIMEOUT_MS = 8000;

const SAFE_CODE_REGEX = /^[a-z0-9_.-]{1,64}$/i;
const SAFE_NODE_ERR_CODE_REGEX = /^[A-Z][A-Z0-9_]{1,40}$/;

export type BrevoErrorCategory =
  | "timeout"
  | "network_error"
  | "bad_request"
  | "unauthorized"
  | "forbidden"
  | "rate_limited"
  | "upstream_error"
  | "http_error";

export interface BrevoErrorLogEntry {
  event: "brevo_email_send_failed";
  category: BrevoErrorCategory;
  statusCode?: number;
  brevoErrorCode?: string;
  networkErrorCode?: string;
}

export interface BrevoLogger {
  error(entry: BrevoErrorLogEntry): void;
}

const defaultBrevoLogger: BrevoLogger = {
  error(entry: BrevoErrorLogEntry): void {
    console.error(JSON.stringify(entry));
  },
};

export interface SendVerificationOtpEmailInput {
  email: string;
  name: string;
  otp: string;
  expiryMinutes?: number;
}

export interface BrevoServiceDeps {
  config?: EnvConfig;
  fetchFn?: typeof fetch;
  logger?: BrevoLogger;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function sendVerificationOtpEmail(
  input: SendVerificationOtpEmailInput,
  deps?: BrevoServiceDeps
): Promise<void> {
  const baseConfig = deps?.config ?? loadEnvConfig();
  let brevoConfig;
  try {
    brevoConfig = validateBrevoConfig(baseConfig);
  } catch {
    throw new AppError(
      "Email verification service is currently unavailable.",
      503
    );
  }

  const expiryMinutes = input.expiryMinutes ?? brevoConfig.otpExpiryMinutes;
  const safeName = escapeHtml(input.name || "Reader");
  const safeOtp = escapeHtml(input.otp);

  const textContent = [
    `Hello ${input.name || "Reader"},`,
    "",
    `Your PulseWire verification code is: ${input.otp}`,
    "",
    `This six-digit verification code expires in ${expiryMinutes} minutes.`,
    "If you did not request this verification, you can safely ignore this email.",
  ].join("\n");

  const htmlContent = [
    `<p>Hello ${safeName},</p>`,
    `<p>Your PulseWire verification code is:</p>`,
    `<p style="font-size:24px;font-weight:700;letter-spacing:4px;">${safeOtp}</p>`,
    `<p>This six-digit verification code expires in ${expiryMinutes} minutes.</p>`,
    `<p>If you did not request this verification, you can safely ignore this email.</p>`,
  ].join("");

  const fetchImpl = deps?.fetchFn ?? fetch;
  const logger = deps?.logger ?? defaultBrevoLogger;

  let response: Response;
  try {
    response = await fetchImpl(BREVO_SMTP_EMAIL_URL, {
      method: "POST",
      headers: {
        "api-key": brevoConfig.brevoApiKey,
        "Content-Type": "application/json",
        Accept: "application/json",
      },
      body: JSON.stringify({
        sender: {
          email: brevoConfig.brevoSenderEmail,
          name: brevoConfig.brevoSenderName,
        },
        to: [
          {
            email: input.email,
            name: input.name,
          },
        ],
        subject: "Your PulseWire verification code",
        htmlContent,
        textContent,
      }),
      signal: AbortSignal.timeout(BREVO_TIMEOUT_MS),
    });
  } catch (err) {
    const classified = classifyThrownBrevoError(err);
    logger.error({
      event: "brevo_email_send_failed",
      category: classified.category,
      ...(classified.networkErrorCode
        ? { networkErrorCode: classified.networkErrorCode }
        : {}),
    });
    throw new AppError(
      "Unable to send verification email right now. Please try again shortly.",
      503
    );
  }

  if (!response.ok) {
    const category = classifyHttpStatus(response.status);
    const brevoErrorCode = await extractSanitizedBrevoErrorCode(response);

    logger.error({
      event: "brevo_email_send_failed",
      category,
      statusCode: response.status,
      ...(brevoErrorCode ? { brevoErrorCode } : {}),
    });

    if (response.status === 429) {
      throw new AppError(
        "Email verification service is temporarily rate-limited. Please try again shortly.",
        429
      );
    }

    throw new AppError(
      "Unable to send verification email right now. Please try again shortly.",
      503
    );
  }
}

function classifyHttpStatus(status: number): BrevoErrorCategory {
  if (status === 400) {
    return "bad_request";
  }
  if (status === 401) {
    return "unauthorized";
  }
  if (status === 403) {
    return "forbidden";
  }
  if (status === 429) {
    return "rate_limited";
  }
  if (status >= 500) {
    return "upstream_error";
  }
  return "http_error";
}

function extractSafeErrorCodeValue(value: unknown): string | undefined {
  if (typeof value !== "string") {
    return undefined;
  }
  const trimmed = value.trim();
  if (
    !SAFE_CODE_REGEX.test(trimmed) ||
    trimmed.includes("@") ||
    trimmed.toLowerCase().startsWith("xkeysib-") ||
    /^\d{6}$/.test(trimmed)
  ) {
    return undefined;
  }
  return trimmed;
}

async function extractSanitizedBrevoErrorCode(
  response: Response
): Promise<string | undefined> {
  try {
    let parsed: unknown = null;
    if (typeof response.text === "function") {
      const rawText = await response.text();
      if (typeof rawText === "string" && rawText.trim().length > 0) {
        parsed = JSON.parse(rawText);
      }
    } else if (typeof response.json === "function") {
      parsed = await response.json();
    }

    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return extractSafeErrorCodeValue((parsed as { code?: unknown }).code);
    }
  } catch {
    // Non-JSON or unreadable error body; keep diagnostics safe with statusCode only
  }
  return undefined;
}

function extractSafeNodeErrorCode(err: unknown): string | undefined {
  if (typeof err !== "object" || err === null) {
    return undefined;
  }
  const directCode = (err as { code?: unknown }).code;
  if (
    typeof directCode === "string" &&
    SAFE_NODE_ERR_CODE_REGEX.test(directCode)
  ) {
    return directCode;
  }
  const cause = (err as { cause?: unknown }).cause;
  if (typeof cause === "object" && cause !== null) {
    const causeCode = (cause as { code?: unknown }).code;
    if (
      typeof causeCode === "string" &&
      SAFE_NODE_ERR_CODE_REGEX.test(causeCode)
    ) {
      return causeCode;
    }
  }
  return undefined;
}

function classifyThrownBrevoError(err: unknown): {
  category: "timeout" | "network_error";
  networkErrorCode?: string;
} {
  const errName = err instanceof Error ? err.name : "";
  const nodeCode = extractSafeNodeErrorCode(err);

  if (
    errName === "TimeoutError" ||
    errName === "AbortError" ||
    nodeCode === "ETIMEDOUT" ||
    nodeCode === "UND_ERR_CONNECT_TIMEOUT" ||
    nodeCode === "UND_ERR_HEADERS_TIMEOUT"
  ) {
    return {
      category: "timeout",
      networkErrorCode: nodeCode ?? errName,
    };
  }

  return {
    category: "network_error",
    networkErrorCode: nodeCode ?? (SAFE_CODE_REGEX.test(errName) ? errName : undefined),
  };
}
