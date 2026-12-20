import {
  CodeChallengeMethod,
  LoginTicket,
  OAuth2Client,
  TokenPayload,
} from "google-auth-library";
import type {
  GenerateAuthUrlOpts,
  GetTokenOptions,
  GetTokenResponse,
  VerifyIdTokenOptions,
} from "google-auth-library/build/src/auth/oauth2client";
import {
  EnvConfig,
  GoogleOAuthEnvConfig,
  loadEnvConfig,
  validateGoogleOAuthConfig,
} from "../config/env";
import { normalizeEmail } from "../models/user.model";
import { AppError } from "../utils/AppError";
import {
  generateOAuthNonce,
  generateOAuthState,
  generatePkcePair,
  signOAuthTransaction,
  validateRelativeRedirectPath,
  verifyOAuthStateMatch,
  verifyOAuthTransaction,
} from "../utils/oauth";

const GOOGLE_VALID_ISSUERS = new Set([
  "https://accounts.google.com",
  "accounts.google.com",
]);

export interface GoogleOAuthClientLike {
  generateAuthUrl(opts?: GenerateAuthUrlOpts): string;
  getToken(options: GetTokenOptions): Promise<GetTokenResponse>;
  verifyIdToken(options: VerifyIdTokenOptions): Promise<LoginTicket>;
}

export interface GoogleOAuthServiceDeps {
  config?: EnvConfig;
  oauthClient?: GoogleOAuthClientLike;
  now?: () => number;
}

export interface InitiateGoogleOAuthInput {
  redirectTo?: string;
}

export interface GoogleAuthInitiationResult {
  authorizationUrl: string;
  signedTransaction: string;
}

export interface CompleteGoogleOAuthCallbackInput {
  signedTransaction?: string;
  code?: string;
  state?: string;
  error?: string;
}

export interface ValidatedGoogleIdentity {
  googleId: string;
  email: string;
  emailVerified: true;
  name: string;
  avatarUrl: string | null;
}

export interface CompletedGoogleOAuthResult {
  identity: ValidatedGoogleIdentity;
  redirectTo: string;
}

function resolveValidatedOAuthConfig(
  deps?: GoogleOAuthServiceDeps
): GoogleOAuthEnvConfig {
  const baseConfig = deps?.config ?? loadEnvConfig();
  try {
    return validateGoogleOAuthConfig(baseConfig);
  } catch {
    throw new AppError("Google OAuth service is currently unavailable.", 503);
  }
}

function getOAuthClient(
  config: GoogleOAuthEnvConfig,
  deps?: GoogleOAuthServiceDeps
): GoogleOAuthClientLike {
  if (deps?.oauthClient) {
    return deps.oauthClient;
  }
  return new OAuth2Client({
    clientId: config.googleClientId,
    clientSecret: config.googleClientSecret,
    redirectUri: config.googleCallbackUrl,
  });
}

function sanitizeAvatarUrl(rawPicture: unknown): string | null {
  if (typeof rawPicture !== "string") {
    return null;
  }
  const trimmed = rawPicture.trim();
  if (trimmed.length === 0 || trimmed.length > 500) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      return null;
    }
    return trimmed;
  } catch {
    return null;
  }
}

function sanitizeDisplayName(
  rawName: unknown,
  normalizedEmail: string
): string {
  if (typeof rawName === "string") {
    const cleaned = rawName.replace(/[<>]/g, "").trim();
    if (cleaned.length >= 2) {
      return cleaned.slice(0, 80);
    }
  }
  const localPart = normalizedEmail.split("@")[0]?.trim() || "Reader";
  return localPart.length >= 2 ? localPart.slice(0, 80) : "PulseWire Reader";
}

function assertValidIdTokenPayload(
  payload: TokenPayload | undefined,
  expectedClientId: string,
  expectedNonce: string,
  nowMs: number
): ValidatedGoogleIdentity {
  if (!payload) {
    throw new AppError("Google identity token payload is missing.", 401);
  }

  if (!payload.iss || !GOOGLE_VALID_ISSUERS.has(payload.iss)) {
    throw new AppError("Invalid Google identity token issuer.", 401);
  }

  if (payload.aud !== expectedClientId) {
    throw new AppError("Invalid Google identity token audience.", 401);
  }

  if (typeof payload.exp !== "number" || payload.exp * 1000 <= nowMs) {
    throw new AppError("Google identity token has expired.", 401);
  }

  if (
    typeof payload.nonce !== "string" ||
    !verifyOAuthStateMatch(expectedNonce, payload.nonce)
  ) {
    throw new AppError("Invalid Google identity token nonce.", 401);
  }

  if (payload.email_verified !== true) {
    throw new AppError(
      "Google account email must be verified before signing in.",
      403
    );
  }

  if (typeof payload.sub !== "string" || payload.sub.trim().length === 0) {
    throw new AppError("Google identity token is missing subject.", 401);
  }

  if (typeof payload.email !== "string" || payload.email.trim().length === 0) {
    throw new AppError("Google identity token is missing email.", 401);
  }

  const email = normalizeEmail(payload.email);

  return {
    googleId: payload.sub.trim(),
    email,
    emailVerified: true,
    name: sanitizeDisplayName(payload.name, email),
    avatarUrl: sanitizeAvatarUrl(payload.picture),
  };
}

/**
 * Initiates Google OAuth 2.0 Authorization Code Flow + OIDC + PKCE (S256).
 * Generates cryptographic state, nonce, PKCE verifier/challenge, and signs a 5-minute transaction payload.
 */
export function initiateGoogleOAuth(
  input?: InitiateGoogleOAuthInput,
  deps?: GoogleOAuthServiceDeps
): GoogleAuthInitiationResult {
  const config = resolveValidatedOAuthConfig(deps);
  const client = getOAuthClient(config, deps);
  const nowMs = deps?.now ? deps.now() : Date.now();

  const state = generateOAuthState();
  const nonce = generateOAuthNonce();
  const pkce = generatePkcePair();
  const redirectTo = validateRelativeRedirectPath(input?.redirectTo);

  const signedTransaction = signOAuthTransaction(
    {
      state,
      nonce,
      codeVerifier: pkce.codeVerifier,
      redirectTo,
      issuedAt: nowMs,
    },
    config
  );

  const authorizationUrl = client.generateAuthUrl({
    access_type: "online",
    scope: ["openid", "email", "profile"],
    state,
    nonce,
    code_challenge: pkce.codeChallenge,
    code_challenge_method: CodeChallengeMethod.S256,
    prompt: "select_account",
    redirect_uri: config.googleCallbackUrl,
  });

  return {
    authorizationUrl,
    signedTransaction,
  };
}

/**
 * Validates the signed OAuth transaction cookie, OAuth state, authorization code exchange with PKCE,
 * and Google OIDC ID token claims without exposing tokens, codes, nonce, or secrets.
 */
export async function completeGoogleOAuthCallback(
  input: CompleteGoogleOAuthCallbackInput,
  deps?: GoogleOAuthServiceDeps
): Promise<CompletedGoogleOAuthResult> {
  const config = resolveValidatedOAuthConfig(deps);
  const client = getOAuthClient(config, deps);
  const nowMs = deps?.now ? deps.now() : Date.now();

  if (typeof input.error === "string" && input.error.trim().length > 0) {
    throw new AppError("Google sign-in was cancelled or denied.", 401);
  }

  if (
    typeof input.signedTransaction !== "string" ||
    input.signedTransaction.trim().length === 0
  ) {
    throw new AppError(
      "Invalid or expired OAuth session. Please try again.",
      401
    );
  }

  const tx = verifyOAuthTransaction(input.signedTransaction, config, nowMs);
  if (!tx) {
    throw new AppError(
      "Invalid or expired OAuth session. Please try again.",
      401
    );
  }

  if (
    typeof input.state !== "string" ||
    !verifyOAuthStateMatch(tx.state, input.state)
  ) {
    throw new AppError(
      "Invalid or expired OAuth state. Please try again.",
      401
    );
  }

  const code = typeof input.code === "string" ? input.code.trim() : "";
  if (code.length === 0) {
    throw new AppError("Missing authorization code from Google callback.", 400);
  }

  let tokenResponse: GetTokenResponse;
  try {
    tokenResponse = await client.getToken({
      code,
      codeVerifier: tx.codeVerifier,
      redirect_uri: config.googleCallbackUrl,
    });
  } catch {
    throw new AppError(
      "Unable to complete Google authentication. Please try again.",
      502
    );
  }

  const idToken = tokenResponse?.tokens?.id_token;
  if (typeof idToken !== "string" || idToken.trim().length === 0) {
    throw new AppError(
      "Google authentication did not return a valid identity token.",
      401
    );
  }

  let ticket: LoginTicket;
  try {
    ticket = await client.verifyIdToken({
      idToken,
      audience: config.googleClientId,
    });
  } catch {
    throw new AppError("Google identity verification failed.", 401);
  }

  const identity = assertValidIdTokenPayload(
    ticket.getPayload(),
    config.googleClientId,
    tx.nonce,
    nowMs
  );

  return {
    identity,
    redirectTo: tx.redirectTo,
  };
}
