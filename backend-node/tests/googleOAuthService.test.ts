import crypto from "crypto";
import { LoginTicket, OAuth2Client, TokenPayload } from "google-auth-library";
import { loadEnvConfig } from "../src/config/env";
import {
  completeGoogleOAuthCallback,
  GoogleOAuthClientLike,
  initiateGoogleOAuth,
} from "../src/services/googleOAuth.service";
import { AppError } from "../src/utils/AppError";
import { signOAuthTransaction, verifyOAuthTransaction } from "../src/utils/oauth";

describe("Google OAuth Service (OIDC, PKCE, State, Nonce & ID Token Validation)", () => {
  const nowMs = 1_765_000_000_000;
  const config = loadEnvConfig({
    NODE_ENV: "development",
    GOOGLE_CLIENT_ID: "test-google-client-id.apps.googleusercontent.com",
    GOOGLE_CLIENT_SECRET: "test-google-client-secret-never-exposed",
    GOOGLE_CALLBACK_URL: "http://localhost:5000/api/auth/google/callback",
    FRONTEND_URL: "http://localhost:5173",
    OAUTH_TX_SECRET: "oauth-transaction-secret-minimum-32-chars",
  });

  function buildMockClient(options?: {
    idToken?: string;
    payload?: Partial<TokenPayload> | null;
    tokenError?: Error;
    verifyError?: Error;
  }) {
    const realClient = new OAuth2Client({
      clientId: config.googleClientId,
      clientSecret: config.googleClientSecret,
      redirectUri: config.googleCallbackUrl,
    });

    const getToken = jest.fn(async () => {
      if (options?.tokenError) {
        throw options.tokenError;
      }
      return {
        tokens: {
          id_token:
            options?.idToken !== undefined
              ? options.idToken
              : "mock-google-id-token",
          access_token: "mock-google-access-token",
        },
        res: null,
      };
    });

    const verifyIdToken = jest.fn(async () => {
      if (options?.verifyError) {
        throw options.verifyError;
      }
      const ticket = {
        getPayload: () =>
          options?.payload === null
            ? undefined
            : ({
                iss: "https://accounts.google.com",
                aud: config.googleClientId,
                exp: Math.floor(nowMs / 1000) + 3600,
                sub: "google-sub-12345",
                email: "Aarav.Google@Example.COM",
                email_verified: true,
                name: "Aarav Google",
                picture: "https://lh3.googleusercontent.com/a/avatar.png",
                ...options?.payload,
              } as TokenPayload),
      } as unknown as LoginTicket;
      return ticket;
    });

    const client: GoogleOAuthClientLike = {
      generateAuthUrl: (opts) => realClient.generateAuthUrl(opts),
      getToken: getToken as unknown as GoogleOAuthClientLike["getToken"],
      verifyIdToken:
        verifyIdToken as unknown as GoogleOAuthClientLike["verifyIdToken"],
    };

    return { client, getToken, verifyIdToken };
  }

  describe("initiateGoogleOAuth", () => {
    it("generates Google authorization URL with state, nonce, S256 PKCE challenge, and signed 5-minute transaction", () => {
      const { client } = buildMockClient();

      const result = initiateGoogleOAuth(
        { redirectTo: "/discover" },
        { config, oauthClient: client, now: () => nowMs }
      );

      const url = new URL(result.authorizationUrl);
      expect(url.origin + url.pathname).toBe(
        "https://accounts.google.com/o/oauth2/v2/auth"
      );
      expect(url.searchParams.get("client_id")).toBe(config.googleClientId);
      expect(url.searchParams.get("redirect_uri")).toBe(
        config.googleCallbackUrl
      );
      expect(url.searchParams.get("response_type")).toBe("code");
      expect(url.searchParams.get("scope")).toContain("openid");
      expect(url.searchParams.get("scope")).toContain("email");
      expect(url.searchParams.get("scope")).toContain("profile");
      expect(url.searchParams.get("code_challenge_method")).toBe("S256");
      expect(url.searchParams.get("prompt")).toBe("select_account");

      const tx = verifyOAuthTransaction(
        result.signedTransaction,
        config,
        nowMs + 1000
      );
      expect(tx).not.toBeNull();
      expect(tx?.state).toBe(url.searchParams.get("state"));
      expect(tx?.nonce).toBe(url.searchParams.get("nonce"));
      expect(tx?.redirectTo).toBe("/discover");

      const expectedChallenge = crypto
        .createHash("sha256")
        .update(tx!.codeVerifier, "ascii")
        .digest("base64url");
      expect(url.searchParams.get("code_challenge")).toBe(expectedChallenge);
      expect(result.authorizationUrl).not.toContain(tx!.codeVerifier);
      expect(result.authorizationUrl).not.toContain(config.googleClientSecret);
      expect(result.authorizationUrl).not.toContain(config.oauthTxSecret);
    });

    it("fails safely with 503 when OAuth configuration is missing", () => {
      const emptyConfig = loadEnvConfig({});
      expect(() =>
        initiateGoogleOAuth({}, { config: emptyConfig, now: () => nowMs })
      ).toThrow(AppError);

      try {
        initiateGoogleOAuth({}, { config: emptyConfig, now: () => nowMs });
      } catch (err) {
        expect((err as AppError).statusCode).toBe(503);
      }
    });
  });

  describe("completeGoogleOAuthCallback", () => {
    function createSignedTx(overrides?: { issuedAt?: number }) {
      const txPayload = {
        state: "valid-state-token-0123456789abcdef",
        nonce: "valid-nonce-token-0123456789abcdef",
        codeVerifier: "valid-pkce-verifier-0123456789abcdef0123456789abcdef",
        redirectTo: "/discover",
        issuedAt: overrides?.issuedAt ?? nowMs,
      };
      return {
        txPayload,
        signed: signOAuthTransaction(txPayload, config),
      };
    }

    it("rejects missing, tampered, or expired (>5 min) OAuth transaction cookies", async () => {
      const { client } = buildMockClient();
      const { txPayload, signed } = createSignedTx();

      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: undefined, code: "auth-code", state: txPayload.state },
          { config, oauthClient: client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      await expect(
        completeGoogleOAuthCallback(
          {
            signedTransaction: `${signed}tamper`,
            code: "auth-code",
            state: txPayload.state,
          },
          { config, oauthClient: client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "auth-code", state: txPayload.state },
          { config, oauthClient: client, now: () => nowMs + 5 * 60 * 1000 + 1 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });
    });

    it("rejects state mismatch, missing code, Google denial, and token exchange failure without leaking secrets", async () => {
      const { txPayload, signed } = createSignedTx();
      const { client } = buildMockClient();

      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "auth-code", state: "wrong-state" },
          { config, oauthClient: client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "", state: txPayload.state },
          { config, oauthClient: client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 400 });

      await expect(
        completeGoogleOAuthCallback(
          {
            signedTransaction: signed,
            error: "access_denied",
            state: txPayload.state,
          },
          { config, oauthClient: client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const failingExchange = buildMockClient({
        tokenError: new Error(
          `invalid_grant secret=${config.googleClientSecret} verifier=${txPayload.codeVerifier}`
        ),
      });
      let caught: unknown;
      try {
        await completeGoogleOAuthCallback(
          {
            signedTransaction: signed,
            code: "secret-auth-code",
            state: txPayload.state,
          },
          { config, oauthClient: failingExchange.client, now: () => nowMs + 1000 }
        );
      } catch (err) {
        caught = err;
      }
      expect(caught).toBeInstanceOf(AppError);
      expect((caught as AppError).statusCode).toBe(502);
      expect((caught as AppError).message).not.toContain(
        config.googleClientSecret
      );
      expect((caught as AppError).message).not.toContain(txPayload.codeVerifier);
    });

    it("rejects invalid ID token signature, wrong audience, invalid issuer, expiry, nonce mismatch, and unverified email", async () => {
      const { txPayload, signed } = createSignedTx();

      const badSig = buildMockClient({
        verifyError: new Error("Invalid token signature"),
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          { config, oauthClient: badSig.client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const wrongAud = buildMockClient({
        payload: { nonce: txPayload.nonce, aud: "different-client-id" },
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          { config, oauthClient: wrongAud.client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const badIssuer = buildMockClient({
        payload: { nonce: txPayload.nonce, iss: "https://evil.example.com" },
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          { config, oauthClient: badIssuer.client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const expiredToken = buildMockClient({
        payload: {
          nonce: txPayload.nonce,
          exp: Math.floor((nowMs - 10_000) / 1000),
        },
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          { config, oauthClient: expiredToken.client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const nonceMismatch = buildMockClient({
        payload: { nonce: "different-nonce" },
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          { config, oauthClient: nonceMismatch.client, now: () => nowMs + 1000 }
        )
      ).rejects.toMatchObject({ statusCode: 401 });

      const unverifiedEmail = buildMockClient({
        payload: { nonce: txPayload.nonce, email_verified: false },
      });
      await expect(
        completeGoogleOAuthCallback(
          { signedTransaction: signed, code: "code", state: txPayload.state },
          {
            config,
            oauthClient: unverifiedEmail.client,
            now: () => nowMs + 1000,
          }
        )
      ).rejects.toMatchObject({ statusCode: 403 });
    });

    it("accepts valid Google ID token, verifies PKCE & nonce, normalizes email, and returns validated identity", async () => {
      const { txPayload, signed } = createSignedTx();
      const { client, getToken, verifyIdToken } = buildMockClient({
        payload: {
          nonce: txPayload.nonce,
          iss: "accounts.google.com",
          email: "  User.Name@Example.COM ",
          email_verified: true,
          sub: "google-uid-999",
          name: "  Aarav <Sharma>  ",
          picture: "https://lh3.googleusercontent.com/a/photo.jpg",
        },
      });

      const result = await completeGoogleOAuthCallback(
        { signedTransaction: signed, code: "auth-code-1", state: txPayload.state },
        { config, oauthClient: client, now: () => nowMs + 5_000 }
      );

      expect(getToken).toHaveBeenCalledWith({
        code: "auth-code-1",
        codeVerifier: txPayload.codeVerifier,
        redirect_uri: config.googleCallbackUrl,
      });
      expect(verifyIdToken).toHaveBeenCalledWith({
        idToken: "mock-google-id-token",
        audience: config.googleClientId,
      });
      expect(result).toEqual({
        identity: {
          googleId: "google-uid-999",
          email: "user.name@example.com",
          emailVerified: true,
          name: "Aarav Sharma",
          avatarUrl: "https://lh3.googleusercontent.com/a/photo.jpg",
        },
        redirectTo: "/discover",
      });
    });
  });
});
