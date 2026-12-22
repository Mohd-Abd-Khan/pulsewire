# Authentication & User Management

PulseWire 2.0 secures accounts through Express (`backend-node/`) with MongoDB Atlas persistence, short-lived in-memory JWT access tokens, rotating `HttpOnly` refresh cookies, Brevo email OTP verification, and Google OAuth 2.0 / OIDC.

---

## 1. Signup, Email OTP Verification & Login

### Local Registration (`POST /api/auth/signup`)
- **Validation ([auth.validators.ts](../backend-node/src/validators/auth.validators.ts)):** `.strict()` Zod schema enforcing trimmed, HTML-stripped `name` (`2–80` chars), normalized lowercase `email`, and `password` (`8–128` chars with at least one letter and one number).
- **Password Hashing:** `bcryptjs` with cost factor `12` (`hashPassword`).
- **Pending Account Reuse:** Re-signing up with an already **verified** email returns `409 Conflict`. Re-signing up with an **unverified** email checks OTP cooldown/hourly caps before updating name/passwordHash and sending a fresh OTP.

### Brevo Transactional Email OTP ([brevo.service.ts](../backend-node/src/services/brevo.service.ts), [otp.service.ts](../backend-node/src/services/otp.service.ts))
- Generates a cryptographically random 6-digit OTP and stores **only its HMAC-SHA256 hash** (`OTP_HMAC_SECRET`) in `email_verification_otps` (`5`-minute TTL, `5` max attempts, `60s` resend cooldown, `5` resends/hour cap).
- Uses an atomic in-flight send reservation (`acquireOtpSendReservation`) before calling Brevo (`POST https://api.brevo.com/v3/smtp/email`, `8000ms` timeout). If Brevo fails, `releaseOtpSendReservation` rolls back the reservation without penalizing the user's cooldown or hourly quota, classifying `429` vs other upstream errors cleanly (`503`).
- `POST /api/auth/verify-email` validates the OTP inside a **MongoDB transaction**: verifies expiry and attempt count, sets `isEmailVerified: true`, deletes the OTP document, creates a refresh token family, and issues access + refresh tokens.
- `POST /api/auth/resend-otp` always returns a generic `200` message for unknown or already-verified emails to prevent account enumeration.

### Local Login (`POST /api/auth/login`)
- Compares password against `passwordHash` (`401` for invalid email/password or Google-only accounts lacking `passwordHash`).
- Rejects unverified local accounts with `403` (`"Email is not verified..."`), updates `lastLoginAt`, creates a refresh session, and returns `{ accessToken, expiresIn, user }`.

---

## 2. JWT Access Tokens, Refresh Rotation & Reuse Detection

Implemented in [jwt.service.ts](../backend-node/src/services/jwt.service.ts), [token.service.ts](../backend-node/src/services/token.service.ts), [auth.middleware.ts](../backend-node/src/middleware/auth.middleware.ts), and [authCookies.ts](../backend-node/src/utils/authCookies.ts).

### Access Tokens
- Short-lived `HS256` JWT (`JWT_ACCESS_EXPIRES_IN`, default `15m`) validated against `JWT_ISSUER` (`pulsewire-api`) and `JWT_AUDIENCE` (`pulsewire-client`).
- Stored **only in browser memory** (`inMemoryAccessToken` in [client.ts](../frontend/src/api/client.ts))—never `localStorage` or `sessionStorage`.
- `requireAuth` reads strictly from `Authorization: Bearer <token>`, verifies claims and `isEmailVerified === true`, and attaches sanitized `PublicUser` to `req.user`.

### Refresh Cookies & Transactional Rotation
- Refresh tokens are signed JWTs carrying `familyId` (`fid`) and `jti`, persisted in MongoDB `refresh_tokens` strictly as **SHA-256 hashes**.
- Delivered in `HttpOnly` cookie `pulsewire_refresh`:
  - `httpOnly: true`
  - `path: "/api/auth"`
  - `sameSite: config.cookieCrossSite ? "none" : "lax"`
  - `secure: config.nodeEnv === "production" || config.cookieCrossSite`
  - `maxAge: jwtRefreshExpiresDays * 86400 * 1000` (default `7` days)
- **Rotation (`POST /api/auth/refresh`):** Runs inside a MongoDB `ClientSession` transaction (`503` if transactions are unavailable). Conditionally revokes the active token (`revokedAt: null`) and inserts the replacement inside the same `familyId` with `replacedByTokenHash`.
- **Reuse Detection:** If a previously revoked or replaced refresh token is presented, the entire `familyId` is revoked (`reuse_detected`) transactionally, the refresh cookie is cleared, and `401` is returned.
- **Logout (`POST /api/auth/logout`):** Idempotently revokes the presented token family (`logout`) and clears the `pulsewire_refresh` cookie.

---

## 3. Google OAuth 2.0 / OpenID Connect

Implemented in [googleOAuth.service.ts](../backend-node/src/services/googleOAuth.service.ts), [googleAccount.service.ts](../backend-node/src/services/googleAccount.service.ts), and [googleOAuth.controller.ts](../backend-node/src/controllers/googleOAuth.controller.ts).

1. **Initiation (`GET /api/auth/google`):** Generates cryptographic `state`, `nonce`, and PKCE `S256` verifier/challenge; signs a 5-minute `HttpOnly` transaction cookie (`pulsewire_oauth_tx`, `Path=/api/auth/google`, `SameSite=Lax`); redirects `302` to Google's Authorization Code endpoint.
2. **Callback Validation (`GET /api/auth/google/callback`):** Verifies the signed TX cookie and constant-time `state`, exchanges the authorization code with PKCE `code_verifier`, and verifies the Google ID token via `google-auth-library` (`iss`, `aud`, `exp`, `nonce`, and `email_verified === true`).
3. **Account Resolution (`resolveGoogleAccount`):**
   - Existing `googleId` -> updates `lastLoginAt` (and avatar if absent).
   - Existing **verified** local account matching email -> links `googleId` & `"google"` provider while preserving `user._id` and `passwordHash`.
   - Existing **unverified** local account matching email -> converts transactionally to Google-verified (`passwordHash: null`, `authProviders: ["google"]`, deletes pending OTP).
   - New user -> inserts verified Google user.
4. **Session Handoff:** Sets the `pulsewire_refresh` cookie, clears `pulsewire_oauth_tx`, and redirects `302` to `${FRONTEND_URL}/auth/callback` with **no tokens in query parameters**. [OAuthCallbackView.tsx](../frontend/src/components/auth/OAuthCallbackView.tsx) restores the session via `POST /api/auth/refresh` + `GET /api/auth/me`.

---

## 4. User Profile, Preferences & User-Scoped Data

### Profile & Preferences ([users.controller.ts](../backend-node/src/controllers/users.controller.ts), [users.validators.ts](../backend-node/src/validators/users.validators.ts))
- **`GET /api/auth/me`**: Returns sanitized `PublicUser` projection (never exposes `passwordHash` or `googleId`; `404` if deleted).
- **`PATCH /api/users/me`**: Allows `name` (`2–80` chars, HTML stripped) and `avatarUrl` (`http(s)://` URL <= 500 chars or `null`). Strict schema rejects immutable fields (`email`, `isEmailVerified`, `authProviders`, `googleId`, `passwordHash`, `_id`).
- **`PATCH /api/users/me/preferences`**: Updates `preferredCategories` (unique subset of `Tech`, `Finance`, `Global`, `Sports`), `defaultCategory`, `preferredTopics` (deduplicated up to `15` items of `2–40` chars), `theme` (`light`, `dark`, `system`), and `summaryLength` (`short`, `medium`, `detailed`).

### Bookmarks & Reading History ([userData.service.ts](../backend-node/src/services/userData.service.ts), [userData.repository.ts](../backend-node/src/repositories/userData.repository.ts))
- All routes (`GET/POST /api/bookmarks`, `DELETE /api/bookmarks/:id`, `GET/POST /api/history`) require `requireAuth` and derive user identity **exclusively from `req.user.id`**.
- **User Isolation:** Every MongoDB filter uses `{ userId: req.user.id }`, preventing cross-account reads/deletes and keeping legacy `demo-user-01` records untouched and isolated.
- **Duplicate & Race Safety:** Compound unique indexes `uniq_user_bookmark` and `uniq_user_history` prevent duplicates; concurrent bookmark inserts handle MongoDB `E11000` idempotently (`alreadyExists: true`).
- **Article Integrity:** `resolveTrustedArticle()` resolves articles from server `ArticleCache` or the user's own MongoDB records, permitting a client fallback payload **only** when `sha256(url.trim().toLowerCase())[:16] === articleId`.
