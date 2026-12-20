import crypto from "crypto";
import { EnvConfig, loadEnvConfig } from "../config/env";

export interface PkcePair {
  codeVerifier: string;
  codeChallenge: string;
  codeChallengeMethod: "S256";
}

export interface OAuthTransactionPayload {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectTo: string;
  issuedAt: number;
}

const OAUTH_TX_TTL_MS = 5 * 60 * 1000;

function resolveOAuthTxSecret(config: EnvConfig): string {
  const secret = config.oauthTxSecret;
  if (typeof secret !== "string" || secret.length < 32) {
    throw new Error(
      "Invalid OAUTH_TX_SECRET configuration: must be at least 32 characters."
    );
  }
  return secret;
}

export function generateOAuthState(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generateOAuthNonce(): string {
  return crypto.randomBytes(32).toString("base64url");
}

export function generatePkcePair(): PkcePair {
  const codeVerifier = crypto.randomBytes(64).toString("base64url");
  const codeChallenge = crypto
    .createHash("sha256")
    .update(codeVerifier, "ascii")
    .digest("base64url");

  return {
    codeVerifier,
    codeChallenge,
    codeChallengeMethod: "S256",
  };
}

export function validateRelativeRedirectPath(redirectTo?: string): string {
  if (typeof redirectTo !== "string") {
    return "/";
  }
  const trimmed = redirectTo.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return "/";
  }
  if (/[\r\n]/.test(trimmed)) {
    return "/";
  }
  return trimmed;
}

export function verifyOAuthStateMatch(
  expectedState: string,
  receivedState: string
): boolean {
  if (
    typeof expectedState !== "string" ||
    typeof receivedState !== "string" ||
    expectedState.length === 0 ||
    expectedState.length !== receivedState.length
  ) {
    return false;
  }

  return crypto.timingSafeEqual(
    Buffer.from(expectedState, "utf8"),
    Buffer.from(receivedState, "utf8")
  );
}

export function signOAuthTransaction(
  payload: OAuthTransactionPayload,
  config: EnvConfig = loadEnvConfig()
): string {
  const secret = resolveOAuthTxSecret(config);
  const encodedPayload = Buffer.from(JSON.stringify(payload), "utf8").toString(
    "base64url"
  );
  const signature = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload, "utf8")
    .digest("base64url");

  return `${encodedPayload}.${signature}`;
}

export function verifyOAuthTransaction(
  signedValue: string,
  config: EnvConfig = loadEnvConfig(),
  nowMs: number = Date.now()
): OAuthTransactionPayload | null {
  const secret = resolveOAuthTxSecret(config);
  if (typeof signedValue !== "string" || !signedValue.includes(".")) {
    return null;
  }

  const parts = signedValue.split(".");
  if (parts.length !== 2) {
    return null;
  }

  const [encodedPayload, providedSig] = parts;
  if (!encodedPayload || !providedSig) {
    return null;
  }

  const expectedSig = crypto
    .createHmac("sha256", secret)
    .update(encodedPayload, "utf8")
    .digest("base64url");

  const providedBuf = Buffer.from(providedSig, "utf8");
  const expectedBuf = Buffer.from(expectedSig, "utf8");
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return null;
  }

  try {
    const parsed = JSON.parse(
      Buffer.from(encodedPayload, "base64url").toString("utf8")
    ) as Partial<OAuthTransactionPayload>;

    if (
      typeof parsed.state !== "string" ||
      typeof parsed.nonce !== "string" ||
      typeof parsed.codeVerifier !== "string" ||
      typeof parsed.redirectTo !== "string" ||
      typeof parsed.issuedAt !== "number"
    ) {
      return null;
    }

    if (
      nowMs - parsed.issuedAt > OAUTH_TX_TTL_MS ||
      parsed.issuedAt > nowMs + 60_000
    ) {
      return null;
    }

    return {
      state: parsed.state,
      nonce: parsed.nonce,
      codeVerifier: parsed.codeVerifier,
      redirectTo: validateRelativeRedirectPath(parsed.redirectTo),
      issuedAt: parsed.issuedAt,
    };
  } catch {
    return null;
  }
}
