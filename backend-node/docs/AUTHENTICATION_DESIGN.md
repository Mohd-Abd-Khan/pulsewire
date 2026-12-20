# PulseWire 2.0 — Authentication Architecture & API Design

**Status:** Approved Design Specification (Phase 2C — Design Only; Implementation Pending)  
**Target Service:** `backend-node/` (`Node.js + Express.js + TypeScript + MongoDB Atlas`)  
**Existing Baseline Preserved:** `backend/` (Python FastAPI on port `8000`) and `frontend/` (React + TypeScript on port `5173`) remain untouched during this design phase.

---

## 1. Architecture Alignment & Existing `backend-node/` Context

### 1.1 Existing `backend-node/` Structure
From inspection of `backend-node/`:
- `src/app.ts` — Express factory (`createApp`), disables `x-powered-by`, configures `cors` (`credentials: true`, `Authorization` header already allowed), `express.json({ limit: "100kb" })`, `/api/health`, `notFoundHandler`, `errorHandler`.
- `src/server.ts` — HTTP server on `PORT=5000` with graceful `SIGINT`/`SIGTERM` shutdown and MongoDB lifecycle hooks.
- `src/config/env.ts` — Loads `.env` and exports validated `EnvConfig`.
- `src/config/database.ts` — Singleton `MongoClient` connecting to `MONGODB_DB_NAME=news_aggregator` (`connectDatabase`, `getDatabase`, `checkDatabaseHealth`, `disconnectDatabase`).
- `src/middleware/error.middleware.ts` — Standardized JSON error format:
  ```json
  {
    "status": "error",
    "statusCode": 400,
    "detail": "Human-readable error message"
  }
  ```
- `src/utils/AppError.ts` — Operational error class (`statusCode`, `isOperational`).

### 1.2 Approved Auth Architecture Components
1. **Custom JWT Authentication** (`HS256` signed short-lived Access Tokens in memory / `Authorization: Bearer <token>`).
2. **Opaque/Signed Refresh Tokens** stored as **SHA-256 hashes** in MongoDB with **token family rotation & reuse detection**, delivered in `HttpOnly` cookies.
3. **Email OTP Verification** via **Brevo Transactional Email REST API** (`6-digit` OTP, `5-minute` TTL, hashed in MongoDB, max attempts, resend cooldown).
4. **Google OAuth 2.0 + OpenID Connect (OIDC)** using **Authorization Code Flow + `state` + PKCE** (`S256`), validating ID token issuer/audience/signature and `email_verified === true`, then issuing PulseWire's own access + refresh tokens.
5. **User Profile & Preferences Management** (`GET /api/auth/me`, `PATCH /api/users/me`, `PATCH /api/users/me/preferences`).

---

## 2. MongoDB Database Design (`news_aggregator`)

All user IDs use MongoDB `ObjectId` as `_id` in `users`. All user-owned collections (`refresh_tokens`, `email_verification_otps`, and future migrated `bookmarks` / `reading_history`) store `userId` as the **24-character hex string representation** (`user._id.toHexString()`).

### 2.1 Collection: `users`

**Document Schema:**
```typescript
interface UserDocument {
  _id: ObjectId;
  email: string;                    // Required, lowercase, trimmed, unique
  name: string;                     // Required, trimmed (2..80 chars)
  avatarUrl: string | null;         // Optional, validated https:// URL or null
  passwordHash: string | null;      // Required for local auth; null for Google-only accounts
  authProviders: Array<"local" | "google">; // Non-empty array tracking linked sign-in methods
  googleId: string | null;          // Optional Google OIDC `sub` claim; sparse unique when present
  isEmailVerified: boolean;         // Required, default false for local signup, true for verified Google
  preferences: {
    preferredCategories: Array<"Tech" | "Finance" | "Global" | "Sports">; // Default ["Tech", "Global"]
    defaultCategory: "Tech" | "Finance" | "Global" | "Sports";            // Default "Tech"
    preferredTopics: string[];      // Optional custom keywords (max 15, each 2..40 chars)
    theme: "light" | "dark" | "system";                                   // Default "system"
    summaryLength: "short" | "medium" | "detailed";                       // Default "medium"
  };
  lastLoginAt: Date | null;         // Optional, updated on login / OAuth callback
  createdAt: Date;                  // Required UTC timestamp
  updatedAt: Date;                  // Required UTC timestamp
}
```

**Validation Rules:**
- `email`: valid email format, normalized `.trim().toLowerCase()`, max 254 chars.
- `name`: non-empty string, 2–80 chars, HTML tags stripped.
- `passwordHash`: never returned in any API response; raw password validated at input (`8..128` chars, at least 1 letter & 1 number) and hashed with `bcryptjs` (cost factor `12`).
- `avatarUrl`: optional; must start with `https://` or `http://` if non-null.
- `preferences.preferredCategories`: non-empty subset of `["Tech", "Finance", "Global", "Sports"]`.
- `preferences.defaultCategory`: must be one of `["Tech", "Finance", "Global", "Sports"]`.
- `preferences.theme`: must be `"light"`, `"dark"`, or `"system"`.
- `preferences.summaryLength`: must be `"short"`, `"medium"`, or `"detailed"`.

**Indexes:**
1. `uniq_user_email`: `{ email: 1 }`, `{ unique: true }`
2. `uniq_user_google_id`: `{ googleId: 1 }`, `{ unique: true, partialFilterExpression: { googleId: { $type: "string" } } }` *(avoids duplicate `null` collisions for local-only users)*

**Security Considerations:**
- Projection helper `toPublicUser(doc)` explicitly whitelists `{ id: _id.toHexString(), email, name, avatarUrl, authProviders, isEmailVerified, preferences, createdAt, updatedAt }` so `passwordHash` and `googleId` are never serialized.
- Local login on a Google-only user (`passwordHash === null`) returns a uniform `401 Invalid email or password.` (or generic guidance without confirming account existence during login).

---

### 2.2 Collection: `refresh_tokens`

Supports **refresh token rotation**, **token families**, **reuse detection**, and **automatic TTL cleanup**.

**Document Schema:**
```typescript
interface RefreshTokenDocument {
  _id: ObjectId;
  userId: string;                   // Required: ObjectId hex string of owning user
  familyId: string;                 // Required: UUID v4 shared across one login session's rotation chain
  tokenHash: string;                // Required: SHA-256 hex digest of raw refresh token (unique)
  expiresAt: Date;                  // Required: createdAt + 7 days (TTL target)
  revokedAt: Date | null;           // Null while active; set when rotated, logged out, or family revoked
  revokedReason: "rotated" | "logout" | "reuse_detected" | "password_changed" | null;
  replacedByTokenHash: string | null; // SHA-256 hash of successor token created during rotation
  userAgent: string | null;         // Optional truncated User-Agent (max 256 chars)
  ipAddress: string | null;         // Optional client IP for audit/diagnostics
  createdAt: Date;                  // Required UTC timestamp
}
```

**Indexes:**
1. `uniq_refresh_token_hash`: `{ tokenHash: 1 }`, `{ unique: true }`
2. `idx_refresh_user_family`: `{ userId: 1, familyId: 1 }` *(fast family-wide revocation on reuse detection)*
3. `ttl_refresh_expires_at`: `{ expiresAt: 1 }`, `{ expireAfterSeconds: 0 }` *(MongoDB automatically deletes expired sessions)*

**Relationships:**
- `refresh_tokens.userId` → `users._id.toHexString()` (many-to-one; one user can have multiple active device families).

**Security Considerations:**
- Raw refresh tokens (`crypto.randomBytes(48).toString("base64url")` or signed JWT containing `jti` + `fid`) are **never** stored in MongoDB—only `sha256(rawToken)` is persisted.
- If a DB read leak occurs, attackers cannot mint sessions from `tokenHash`.
- **Atomic Rotation via MongoDB Transactions:** Refresh token rotation executes the conditional revocation of the current token and insertion of the replacement token inside a single MongoDB multi-document ACID transaction (supported natively by MongoDB Atlas replica sets). If insertion fails, the transaction aborts and the prior token remains valid.

---

### 2.3 Collection: `email_verification_otps`

**Document Schema:**
```typescript
interface EmailVerificationOtpDocument {
  _id: ObjectId;
  userId: string;                   // Required: ObjectId hex string of target user
  email: string;                    // Required: lowercase email address
  purpose: "email_verification";    // Explicit purpose scoping
  otpHash: string;                  // Required: HMAC-SHA256(secret, `${email}:${otp}`)
  attemptCount: number;             // Required: starts at 0, incremented atomically on failed verification
  maxAttempts: number;              // Required: default 5
  resendCount: number;              // Required: tracks resends within window (default 0)
  lastSentAt: Date;                 // Required: used to enforce 60-second resend cooldown
  expiresAt: Date;                  // Required: lastSentAt + 5 minutes (TTL target)
  createdAt: Date;                  // Required UTC timestamp
}
```

**Indexes:**
1. `uniq_active_otp_user_purpose`: `{ userId: 1, purpose: 1 }`, `{ unique: true }`
2. `idx_otp_email`: `{ email: 1, purpose: 1 }`
3. `ttl_otp_expires_at`: `{ expiresAt: 1 }`, `{ expireAfterSeconds: 0 }` *(background cleanup of abandoned OTPs after 5 minutes)*

**Why `uniq_active_otp_user_purpose` Is Valid and Safe:**
- At most **one** OTP document exists per `(userId, purpose)` at any time.
- **Replacement / Resend (`updateOne` + `upsert: true`):** Instead of inserting a second document, issuing a replacement OTP updates the single existing document in place—resetting `attemptCount: 0` and updating `otpHash`, `lastSentAt`, and `expiresAt`. This works safely even when an expired or attempt-locked (`attemptCount >= 5`) OTP record still exists, without depending on MongoDB's background TTL monitor running immediately.
- **Consumption (`deleteOne` inside Transaction):** On successful verification, the user's `isEmailVerified` update and `email_verification_otps.deleteOne` execute inside a **MongoDB transaction** so both succeed or fail together, and no consumed OTP record is retained to block future records.

**OTP Lifecycle Rules:**
- **Format:** Cryptographically random 6-digit numeric string (`000000`–`999999` via `crypto.randomInt(0, 1_000_000).toString().padStart(6, "0")`).
- **Expiry:** 5 minutes (`300s`) from `lastSentAt`.
- **Storage:** Plaintext OTP values are **never** stored; hashed with server secret using `HMAC-SHA256` and compared via `crypto.timingSafeEqual`.
- **Max Attempts:** Default `5` failed guesses (`attemptCount` incremented atomically); reaching `5` locks verification until a replacement OTP is issued via `resend-otp` or unverified `signup`.
- **Resend Cooldown:** `60` seconds between sends (`now - lastSentAt < 60s` → `429 Too Many Requests`).

---

### 2.4 Existing User-Owned Collections (`bookmarks` & `reading_history`)

Per Section 8 rules:
- **Preserve existing MongoDB index names** verbatim when Express later accesses them:
  - `bookmarks`: `uniq_user_bookmark` `(userId ASC, articleId ASC, unique: true)` and `user_bookmarks_recent` `(userId ASC, savedAt DESC)`
  - `reading_history`: `uniq_user_history` `(userId ASC, articleId ASC, unique: true)` and `user_history_recent` `(userId ASC, viewedAt DESC)`
- **Preserve article ID generation:** `sha256(url.trim().toLowerCase()).slice(0, 16)`.
- **No legacy data migration:** Old `demo-user-01` records remain untouched in Atlas and are **never** linked or copied to newly registered users; every new user starts with an empty `bookmarks` and `reading_history` set scoped to their `user._id.toHexString()`.

---

## 3. Authentication API Contracts

All error responses adhere to the existing `backend-node` `errorHandler` shape:
```json
{
  "status": "error",
  "statusCode": 400,
  "detail": "Validation or domain error message"
}
```

### 3.1 `POST /api/auth/signup`
- **Purpose:** Register a local email/password user, store `isEmailVerified: false`, generate a 6-digit OTP, and send verification email via Brevo.
- **Auth:** Public (rate-limited by IP + email).
- **Request Body:**
  ```json
  {
    "name": "Aarav Sharma",
    "email": "aarav@example.com",
    "password": "Password123"
  }
  ```
- **Validation & Security Rules:**
  - `name`: 2–80 chars; `email`: valid email, normalized lowercase; `password`: 8–128 chars, requires at least 1 letter + 1 digit.
  - Password hashed exclusively with `bcryptjs` (cost factor `12`).
  - If a **verified** user already exists for `email` → `409 Conflict` (`"An account with this email already exists."`). Never modify verified accounts through this flow.
  - If an **unverified** local user exists for `email` → allow updating `name` and `passwordHash`, enforce the `60s` resend cooldown (`429` if `<60s` since `lastSentAt`), and replace the existing OTP record via `updateOne({ userId, purpose }, { $set: { email, otpHash, attemptCount: 0, lastSentAt: now, expiresAt }, $inc: { resendCount: 1 }, $setOnInsert: { maxAttempts: 5, createdAt: now } }, { upsert: true })` (invalidating the previous OTP and safely replacing expired/locked records).
  - If Brevo delivery fails → do not leave an active cooldown blocking immediate retry; return `503 Service Unavailable`.
- **Success Response (`201 Created`):**
  ```json
  {
    "message": "Account created. Please verify your email using the 6-digit OTP sent to your inbox.",
    "requiresVerification": true,
    "email": "aarav@example.com",
    "otpExpiresInSeconds": 300,
    "resendCooldownSeconds": 60
  }
  ```
  *(Does NOT issue JWTs until email is verified.)*
- **Error Codes:** `400` (validation/malformed JSON), `409` (email already registered), `429` (rate limit / cooldown), `503` (DB or Brevo unavailable).

---

### 3.2 `POST /api/auth/verify-email`
- **Purpose:** Verify 6-digit OTP, activate local account (`isEmailVerified = true`), invalidate OTP, and issue Access Token + Refresh Cookie (auto-login on verification).
- **Auth:** Public (rate-limited).
- **Request Body:**
  ```json
  {
    "email": "aarav@example.com",
    "otp": "482910"
  }
  ```
- **Validation & Security Rules:**
  - `otp`: exact 6 numeric digits (`/^\d{6}$/`).
  - Fetch OTP doc by `{ email, purpose: "email_verification" }`; verify it exists, `expiresAt > now`, and `attemptCount < maxAttempts`.
  - Constant-time comparison (`crypto.timingSafeEqual`) of `otpHash`.
  - **On mismatch:** Atomically increment `attemptCount` via `findOneAndUpdate({ _id: otpDoc._id, attemptCount: { $lt: otpDoc.maxAttempts }, expiresAt: { $gt: now } }, { $inc: { attemptCount: 1 } }, { returnDocument: "after" })`; if updated `attemptCount >= maxAttempts`, return `429` (`"Maximum verification attempts exceeded. Please request a new OTP."`), otherwise return `400` (`"Invalid verification OTP."`).
  - **On success (MongoDB Transaction):** Execute inside a MongoDB `ClientSession` transaction (`session.withTransaction`):
    1. Verify OTP still matches and is unexpired inside `{ session }`.
    2. Atomically update user: `users.updateOne({ _id: user._id }, { $set: { isEmailVerified: true, lastLoginAt: now, updatedAt: now } }, { session })`.
    3. Atomically delete OTP: `email_verification_otps.deleteOne({ _id: otpDoc._id }, { session })`.
    4. Commit transaction so user activation and OTP deletion succeed or fail together.
  - Only after transaction commit: create initial refresh token family, set `HttpOnly` cookie, and return `accessToken` + public `user`.
- **Success Response (`200 OK`):**
  - Sets `Set-Cookie: pulsewire_refresh=<raw_refresh_token>; HttpOnly; Path=/api/auth; Max-Age=604800; SameSite=Lax; [Secure when NODE_ENV === "production"]`
  - Body:
    ```json
    {
      "message": "Email verified successfully.",
      "accessToken": "<jwt>",
      "expiresIn": 900,
      "user": {
        "id": "6751a...",
        "email": "aarav@example.com",
        "name": "Aarav Sharma",
        "avatarUrl": null,
        "authProviders": ["local"],
        "isEmailVerified": true,
        "preferences": {
          "preferredCategories": ["Tech", "Global"],
          "defaultCategory": "Tech",
          "preferredTopics": [],
          "theme": "system",
          "summaryLength": "medium"
        }
      }
    }
    ```
- **Error Codes:** `400` (invalid/expired/mismatch OTP), `404` (no pending OTP/user), `429` (max attempts exceeded or IP rate limit), `503` (DB unavailable).

---

### 3.3 `POST /api/auth/resend-otp`
- **Purpose:** Generate and send a new 6-digit OTP to an unverified user after cooldown.
- **Auth:** Public (rate-limited).
- **Request Body:**
  ```json
  {
    "email": "aarav@example.com"
  }
  ```
- **Validation & Security Rules:**
  - If user does not exist or is already verified: return generic `200` (`"If an unverified account exists for this email, a new verification code has been sent."`) — prevents user enumeration without touching verified accounts.
  - Enforce `60s` cooldown (`lastSentAt`) and max resends per hour (e.g., 5/hr) → `429` with `retryAfterSeconds`.
  - Atomically update the single existing OTP document (`updateOne({ userId, purpose: "email_verification" }, { $set: { email, otpHash, attemptCount: 0, lastSentAt: now, expiresAt }, $inc: { resendCount: 1 }, $setOnInsert: { maxAttempts: 5, createdAt: now } }, { upsert: true })`), cleanly replacing any expired or attempt-locked record without waiting for MongoDB TTL background cleanup.
- **Success Response (`200 OK`):**
  ```json
  {
    "message": "Verification OTP sent.",
    "otpExpiresInSeconds": 300,
    "resendCooldownSeconds": 60
  }
  ```
- **Error Codes:** `400`, `429` (cooldown/rate limit), `503` (Brevo/DB unavailable).

---

### 3.4 `POST /api/auth/login`
- **Purpose:** Authenticate verified local user with email + password and establish a new refresh token family.
- **Auth:** Public (rate-limited).
- **Request Body:**
  ```json
  {
    "email": "aarav@example.com",
    "password": "Password123"
  }
  ```
- **Validation & Security Rules:**
  - Constant-time password check using `bcryptjs.compare`.
  - If user does not exist, `passwordHash === null` (Google-only account), or password mismatches → `401 Unauthorized` (`"Invalid email or password."`).
  - If password is valid but `isEmailVerified === false` → `403 Forbidden` (`"Email is not verified. Please verify your email before logging in."`, optionally `{ detail, code: "EMAIL_NOT_VERIFIED" }`).
  - On success: create new `familyId` (`crypto.randomUUID()`), insert hashed refresh token into `refresh_tokens`, set `HttpOnly` cookie, update `lastLoginAt`, return `accessToken` + `user`.
- **Success Response (`200 OK`):**
  - Sets `HttpOnly` refresh cookie + returns `{ accessToken, expiresIn: 900, user }`.
- **Error Codes:** `400`, `401`, `403` (unverified email), `429`, `503`.

---

### 3.5 `POST /api/auth/refresh`
- **Purpose:** Validate the `HttpOnly` refresh token cookie, atomically rotate it inside a MongoDB transaction (revoke old token, insert replacement in the same `familyId`), and detect token reuse.
- **Auth:** Requires valid `pulsewire_refresh` `HttpOnly` cookie (no Bearer token required, since Access Token may be expired).
- **Request Body:** None (reads `req.cookies.pulsewire_refresh`).
- **Validation & Security Rules (Transactional Rotation & Reuse Detection):**
  - *Replica Set Requirement:* Uses a MongoDB multi-document transaction (`ClientSession` + `withTransaction`), supported natively by MongoDB Atlas replica sets.
  1. Missing or malformed cookie → clear cookie, return `401`.
  2. Hash incoming token (`sha256`) and execute steps 3–6:
  3. **Start MongoDB session and transaction** (`session.withTransaction`):
     - Look up the token document (`refresh_tokens.findOne({ tokenHash }, { session })`).
     - If not found or `expiresAt <= now` → abort transaction, clear cookie, return `401`.
     - **Reuse Detection (`doc.revokedAt !== null`):** Abort the rotation transaction (do not issue a replacement), then execute a separate committed update revoking the **entire token family** (`refresh_tokens.updateMany({ familyId: doc.familyId, revokedAt: null }, { $set: { revokedAt: now, revokedReason: "reuse_detected" } })`), clear cookie, log a security warning (without token value), and return `401` (`"Session invalidated due to token reuse. Please sign in again."`).
     - Verify the owning user still exists in `users` (`{ session }`); if missing, abort transaction, clear cookie, return `401`.
     - **Conditional Atomic Revocation:** Execute `refresh_tokens.findOneAndUpdate({ _id: doc._id, revokedAt: null, expiresAt: { $gt: now } }, { $set: { revokedAt: now, revokedReason: "rotated", replacedByTokenHash: newHash } }, { session, returnDocument: "after" })`.
     - If the conditional update returns `null` (e.g., a concurrent refresh request won the race), abort the transaction, **do not** issue a new token, and return `401`.
     - **Insert Replacement Token:** Execute `refresh_tokens.insertOne({ userId: doc.userId, familyId: doc.familyId, tokenHash: newHash, expiresAt: now + 7d, revokedAt: null, revokedReason: null, replacedByTokenHash: null, userAgent, ipAddress, createdAt: now }, { session })`.
     - Commit the transaction.
  4. **Failure / Rollback Guarantee:** If any database error occurs before commit, abort the transaction so the previous refresh token remains active and untouched, and do not send any replacement cookie or access token (`503`).
  5. **Post-Commit Response:** **Only after** the transaction commits successfully, set the replacement `HttpOnly` cookie and return HTTP `200` with the new `accessToken` + `user`.
- **Success Response (`200 OK`):**
  ```json
  {
    "accessToken": "<new-jwt>",
    "expiresIn": 900,
    "user": { "..." }
  }
  ```
- **Error Codes:** `401` (missing/expired/revoked/reused cookie), `503`.

---

### 3.6 `POST /api/auth/logout`
- **Purpose:** Revoke the current refresh token session (and its family) and clear the `HttpOnly` cookie.
- **Auth:** Optional Bearer; reads `pulsewire_refresh` cookie if present (idempotent: returns `200` even if cookie already absent/expired so frontend always clears state cleanly).
- **Request Body:** None (optional `{ "allDevices": true }` can be supported if Bearer auth is valid; default revokes current `familyId`).
- **Database Operation:** `refresh_tokens.updateMany({ familyId }, { $set: { revokedAt: now, revokedReason: "logout" } })`.
- **Success Response (`200 OK`):** Clears `pulsewire_refresh` cookie (`Max-Age=0`) and returns:
  ```json
  {
    "message": "Logged out successfully."
  }
  ```
- **Error Codes:** `503` (only if DB fails while cookie present; cookie still cleared).

---

### 3.7 `GET /api/auth/me`
- **Purpose:** Return the currently authenticated user's profile and preferences.
- **Auth:** **Required** (`Authorization: Bearer <accessToken>`).
- **Request Params/Body:** None.
- **Success Response (`200 OK`):**
  ```json
  {
    "user": {
      "id": "6751a...",
      "email": "aarav@example.com",
      "name": "Aarav Sharma",
      "avatarUrl": null,
      "authProviders": ["local"],
      "isEmailVerified": true,
      "preferences": {
        "preferredCategories": ["Tech", "Global"],
        "defaultCategory": "Tech",
        "preferredTopics": [],
        "theme": "system",
        "summaryLength": "medium"
      },
      "createdAt": "2026-12-05T05:00:00.000Z",
      "updatedAt": "2026-12-05T05:00:00.000Z"
    }
  }
  ```
- **Error Codes:** `401` (missing/invalid/expired Access Token), `404` (user deleted), `503`.

---

### 3.8 `GET /api/auth/google`
- **Purpose:** Initiate Google OAuth 2.0 + OIDC Authorization Code Flow with `state` + PKCE (`code_challenge`, `S256`).
- **Auth:** Public.
- **Query Params:** Optional `redirectTo` (strictly validated against relative path allowlist, e.g. `/` or `/discover`, never open redirect).
- **Execution:**
  1. Generate cryptographic `state` (`32` random bytes), `nonce` (`32` random bytes), and `code_verifier` (`64` random bytes) + `code_challenge = base64url(sha256(code_verifier))`.
  2. Store `{ state, nonce, codeVerifier }` in a short-lived (`5 min`), signed/`HttpOnly` temporary OAuth cookie (`pulsewire_oauth_tx`, `SameSite=Lax`).
  3. Redirect (`302 Found`) to `https://accounts.google.com/o/oauth2/v2/auth` with `client_id`, `redirect_uri`, `response_type=code`, `scope=openid email profile`, `state`, `nonce`, `code_challenge`, `code_challenge_method=S256`, `prompt=select_account`.
- **Error Codes:** `503` (Google OAuth env vars not configured).

---

### 3.9 `GET /api/auth/google/callback`
- **Purpose:** Handle Google's OAuth callback, verify `state` + PKCE + Google ID Token, upsert/link user, set PulseWire `HttpOnly` refresh cookie, and redirect to frontend.
- **Auth:** Public (bound via signed `pulsewire_oauth_tx` cookie + `state`).
- **Query Params:** `code`, `state` (or `error` if user cancelled).
- **Validation & Security Rules:**
  1. Verify `state` query param matches `pulsewire_oauth_tx` cookie (`timingSafeEqual`) and clear the temporary transaction cookie immediately.
  2. Exchange `code` + `code_verifier` at `https://oauth2.googleapis.com/token`.
  3. Verify `id_token` using Google's OIDC JWKS (`google-auth-library` `verifyIdToken`): validate RS256 signature, `iss` (`https://accounts.google.com` or `accounts.google.com`), `aud === GOOGLE_CLIENT_ID`, `exp`, and `nonce`.
  4. Require `payload.email` and `payload.email_verified === true` — reject unverified Google email claims with `403`.
  5. Issue PulseWire refresh token family (`HttpOnly` cookie), redirect (`302`) to `${FRONTEND_URL}/auth/callback` (**never** put access or refresh tokens in URL query/hash), and have the React callback page call `POST /api/auth/refresh` to obtain the short-lived `accessToken` in memory.
- **Error Codes:** `302` redirect to `${FRONTEND_URL}/login?error=...` on user cancellation/verification failure (or `400`/`401`/`502`/`503` if JSON mode).

---

### 3.10 `PATCH /api/users/me`
- **Purpose:** Update authenticated user's profile fields (`name`, `avatarUrl`).
- **Auth:** **Required** (`Authorization: Bearer <accessToken>`).
- **Request Body (at least one field required):**
  ```json
  {
    "name": "Aarav S.",
    "avatarUrl": "https://example.com/avatar.png"
  }
  ```
- **Validation & Security Rules:**
  - `name`: 2–80 chars, HTML stripped.
  - `avatarUrl`: `null` or valid `https://` / `http://` URL (max 500 chars).
  - Reject immutable/privileged fields (`email`, `isEmailVerified`, `authProviders`, `googleId`, `passwordHash`) via strict `zod` `.strict()` schema.
  - Updates `updatedAt = new Date()`.
- **Success Response (`200 OK`):** `{ "message": "Profile updated.", "user": { ... } }`.
- **Error Codes:** `400` (validation), `401` (unauthenticated), `404`, `503`.

---

### 3.11 `PATCH /api/users/me/preferences`
- **Purpose:** Update authenticated user's personalized news reading preferences.
- **Auth:** **Required** (`Authorization: Bearer <accessToken>`).
- **Request Body (all fields optional; at least one required):**
  ```json
  {
    "preferredCategories": ["Tech", "Finance"],
    "defaultCategory": "Tech",
    "preferredTopics": ["artificial intelligence", "semiconductors"],
    "theme": "dark",
    "summaryLength": "medium"
  }
  ```
- **Validation & Security Rules:**
  - `preferredCategories`: non-empty array of unique values from `["Tech", "Finance", "Global", "Sports"]`.
  - `defaultCategory`: must be in `["Tech", "Finance", "Global", "Sports"]`.
  - `preferredTopics`: max 15 strings, each trimmed 2–40 chars, deduplicated.
  - `theme`: `"light" | "dark" | "system"`.
  - `summaryLength`: `"short" | "medium" | "detailed"`.
  - Strict `zod` `.strict()` validation rejects unknown keys. Updates `users.preferences` and `users.updatedAt`.
- **Success Response (`200 OK`):** `{ "message": "Preferences updated.", "preferences": { ... } }`.
- **Error Codes:** `400`, `401`, `404`, `503`.

---

## 4. JWT & Token Lifecycle Security Design

### 4.1 Token Specifications
| Property | Access Token | Refresh Token |
| --- | --- | --- |
| **Format** | Signed JWT (`HS256`) | Opaque 48-byte CSPRNG (`base64url`) or JWT w/ `jti`+`fid` |
| **Lifetime** | `15 minutes` (`900s`) | `7 days` (`604800s`) |
| **Secret** | `JWT_ACCESS_SECRET` (min 32+ chars) | Stored as `SHA-256` hash in MongoDB (`JWT_REFRESH_SECRET` if JWT-wrapped) |
| **Storage on Client** | React **in-memory state** (never `localStorage`) | **`HttpOnly` Cookie** (`pulsewire_refresh`) |
| **Claims Validated** | `sub` (userId), `email`, `iss` (`"pulsewire-api"`), `aud` (`"pulsewire-client"`), `exp`, `iat`, `type: "access"` | Hash lookup + `expiresAt` + `revokedAt === null` + `familyId` |

### 4.2 Cookie Policy
- **Validated Policy Enforcement (No Arbitrary Overrides):**
  - Cookie attributes are derived inside validated configuration (`getRefreshCookieOptions(env)`) so arbitrary environment variables (such as `COOKIE_SECURE=false` in production) can never weaken the approved security policy.
- **Initial Deployment (Same-Site / Reverse Proxy):**
  - `httpOnly: true` (inaccessible to JavaScript `document.cookie`, preventing XSS token theft)
  - `sameSite: "lax"` (enforced for same-site / Vite dev proxy and same-site reverse proxy in production)
  - `secure: env.nodeEnv === "production"` (`true` over HTTPS in production, `false` only when `NODE_ENV !== "production"` on local `http://localhost`)
  - `path: "/api/auth"` (cookie is ONLY transmitted to `/api/auth/*` endpoints, never on `/api/news`, `/api/bookmarks`, etc.)
  - `maxAge: 7 * 24 * 60 * 60 * 1000` (7 days)
- **Future Cross-Site Deployment Requirements:**
  - If the React frontend and Express API are later deployed on separate domains, explicitly enable cross-site mode (e.g., `COOKIE_CROSS_SITE=true` only permitted when `NODE_ENV === "production"` and HTTPS is enforced), setting `sameSite: "none"` and `secure: true` (with `app.set("trust proxy", 1)` behind TLS termination).
  - Because `SameSite=None` permits cross-site cookie attachment, future cross-site deployments **must** also enforce:
    - Strict `CORS_ORIGIN` allowlist validation (no wildcard `*` with `credentials: true`).
    - CSRF protection on cookie-backed state-changing endpoints (`/api/auth/refresh`, `/api/auth/logout`) via `Origin`/`Referer` verification against allowed origins plus a double-submit or custom anti-CSRF header (`X-Requested-With` / signed CSRF token).

### 4.3 Complete Token Lifecycle
1. **Issuance (`verify-email`, `login`, `google/callback`):**
   - Generate `familyId` (UUID v4) and raw refresh token `R0`.
   - Store `{ userId, familyId, tokenHash: sha256(R0), expiresAt: now + 7d, revokedAt: null }` in `refresh_tokens`.
   - Set `R0` in `HttpOnly` cookie; sign 15-min Access Token `A0` with `sub: userId`, `iss`, `aud`, `exp`.
2. **Authenticated API Requests (`/api/auth/me`, `/api/users/me`, future `/api/bookmarks`):**
   - Frontend sends `Authorization: Bearer <A0>`.
   - `authMiddleware` verifies signature, `iss`, `aud`, `exp`, and `type === "access"`, attaching `req.user = { id: payload.sub, email: payload.email }`.
3. **Atomic Refresh & Rotation (`POST /api/auth/refresh`):**
   - When `A0` expires (HTTP `401`), frontend calls `/api/auth/refresh` (`credentials: "include"`).
   - Express starts a MongoDB `ClientSession` transaction, validates `R0` and the owning user, executes a conditional `findOneAndUpdate` (`revokedAt: null`) to mark `R0` revoked (`revokedReason: "rotated"`, `replacedByTokenHash: sha256(R1)`), and inserts `R1` with the **same `familyId`**.
   - If the conditional update fails (concurrent refresh) or insertion fails, Express aborts the transaction so `R0` is not stranded in a half-rotated state and issues no new token.
   - **Only after** the transaction commits does Express update the `HttpOnly` cookie to `R1` and return new Access Token `A1`.
4. **Reuse Detection (Theft Mitigation):**
   - If an attacker (or stale tab) replays `R0` after `R0` was already rotated to `R1`, MongoDB finds `R0` with `revokedAt !== null`.
   - Express aborts rotation, revokes the **entire token family** via `updateMany({ familyId, revokedAt: null }, { $set: { revokedAt: now, revokedReason: "reuse_detected" } })` (revoking `R1` and all descendant tokens), clears the cookie, and returns `401`.
5. **Logout (`POST /api/auth/logout`):**
   - Revokes all active tokens in the cookie's `familyId` (`revokedReason: "logout"`) and clears `pulsewire_refresh`.

---

## 5. Brevo Email OTP Design

- **OTP Generation:** `crypto.randomInt(0, 1_000_000).toString().padStart(6, "0")` (uniformly distributed 6 digits).
- **OTP Hashing:** `crypto.createHmac("sha256", env.otpSecret).update(`${email}:${otp}`).digest("hex")`. Verified with `crypto.timingSafeEqual(Buffer.from(computed), Buffer.from(stored))`.
- **Brevo REST API Integration:**
  - Endpoint: `POST https://api.brevo.com/v3/smtp/email`
  - Headers: `api-key: <BREVO_API_KEY>`, `Content-Type: application/json`, `Accept: application/json` (strictly server-side; **never** exposed to frontend).
  - Payload: `sender: { email: BREVO_SENDER_EMAIL, name: BREVO_SENDER_NAME }`, `to: [{ email, name }]`, `subject: "Your PulseWire verification code"`, `htmlContent` + `textContent` containing the 6-digit OTP and 5-minute expiry notice.
  - HTTP timeout: `8000ms` via `AbortSignal.timeout(8000)`.
- **Rate Limiting & Abuse Protection:**
  - Resend cooldown: `60s` enforced via `email_verification_otps.lastSentAt`.
  - Replacement strategy: upserts the single `(userId, purpose)` document in place, resetting `attemptCount: 0` and updating `otpHash`, `lastSentAt`, and `expiresAt` (`+5 min`) so expired or locked OTPs are cleanly replaced without relying on immediate MongoDB TTL background deletion.
  - Verification attempt cap: `5` attempts max; failed guesses increment `attemptCount` atomically (`$inc: { attemptCount: 1 }`), locking verification at `attemptCount >= 5` until a replacement OTP is issued.
  - Consumption strategy: on successful verification, user verification (`isEmailVerified: true`) and OTP deletion (`deleteOne`) execute inside a MongoDB transaction so no consumed OTP document remains.
  - Express IP rate limits (`express-rate-limit`): e.g., `signup` / `resend-otp` max 5 req / 15 min per IP; `verify-email` max 10 req / 15 min per IP.
- **Brevo Failure Handling:**
  - If Brevo returns non-2xx or times out: log sanitized status code (no API key or OTP logged), do **not** leave a `lastSentAt` cooldown blocking immediate retry (send email before setting cooldown or clear/revert cooldown on failure), and return `503` (`"Unable to send verification email right now. Please try again shortly."`).

---

## 6. Google OAuth 2.0 / OIDC Design

- **Google Developer Console Requirements:**
  - Create OAuth 2.0 Client ID (Web application).
  - Authorized JavaScript origins: `http://localhost:5173` (dev), production frontend URL.
  - Authorized redirect URIs: `http://localhost:5000/api/auth/google/callback` (dev), `https://<api-domain>/api/auth/google/callback` (prod).
  - Scopes: `openid`, `email`, `profile`.
- **Authorization Flow (Authorization Code + `state` + PKCE):**
  1. `GET /api/auth/google` generates `state`, `nonce`, `code_verifier`, computes `S256` `code_challenge`, signs/stores `{ state, nonce, codeVerifier }` in `pulsewire_oauth_tx` `HttpOnly` cookie (5-min maxAge), and redirects to Google.
  2. `GET /api/auth/google/callback` validates `state`, exchanges `code` + `code_verifier` for tokens at Google's token endpoint, and verifies `id_token` using `google-auth-library` (`OAuth2Client.verifyIdToken`), checking:
     - Cryptographic signature against Google's rotating JWKS
     - `iss` ∈ `["https://accounts.google.com", "accounts.google.com"]`
     - `aud === GOOGLE_CLIENT_ID`
     - `exp > now` and `nonce` matches cookie
     - `email_verified === true` (never trust unverified email claims!)
- **Account Creation & Linking Rules:**
  1. Lookup `users` by `googleId = payload.sub`. If found → sign in, update `lastLoginAt` & `avatarUrl` (if empty).
  2. Else lookup `users` by `email = payload.email.toLowerCase()`.
     - **Case A — No existing user:** Insert new user (`email`, `name`, `avatarUrl: payload.picture ?? null`, `passwordHash: null`, `authProviders: ["google"]`, `googleId: payload.sub`, `isEmailVerified: true`, default `preferences`).
     - **Case B — Existing verified local user (`isEmailVerified === true`):** Safe to link because **both** sides verified email ownership. Update `$addToSet: { authProviders: "google" }`, `$set: { googleId: payload.sub, updatedAt: now }` (preserving `passwordHash` so either login works).
     - **Case C — Existing unverified local user (`isEmailVerified === false`):** Only after successful Google ID token validation and confirming `payload.email_verified === true`, execute inside a MongoDB transaction: preserve the existing user `_id`, attach the Google identity (`googleId = payload.sub`), set `passwordHash = null`, set `authProviders = ["google"]`, set `isEmailVerified = true`, and delete any pending `email_verification_otps` record (`deleteOne({ userId, purpose: "email_verification" })`) to prevent unverified-signup pre-hijacking.
- **Issuing PulseWire Tokens:**
  - After upsert/linking, mint PulseWire's own `refresh_tokens` family (`HttpOnly` cookie), redirect (`302`) to `${FRONTEND_URL}/auth/callback` without placing any token in the URL, and let React call `POST /api/auth/refresh` to retrieve the short-lived PulseWire `accessToken`.

---

## 7. Required Environment Variables (`backend-node/.env`)

Documented in `backend-node/.env.example` during implementation (without real secrets). Redundant/weakening overrides such as `COOKIE_SECURE` and `COOKIE_SAME_SITE` are intentionally omitted so the approved initial cookie policy (`httpOnly: true`, `sameSite: "lax"`, `secure: NODE_ENV === "production"`, `path: "/api/auth"`, `maxAge: 7d`) cannot be accidentally bypassed:

```env
# Existing
PORT=5000
NODE_ENV=development
CORS_ORIGIN=http://localhost:5173
MONGODB_URI=
MONGODB_DB_NAME=news_aggregator

# Frontend Redirect & Optional Cross-Site Mode (default: false -> SameSite=Lax)
FRONTEND_URL=http://localhost:5173
# Enable only in future production cross-site deployments over HTTPS (requires CSRF middleware)
# COOKIE_CROSS_SITE=false

# JWT Configuration
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
JWT_ISSUER=pulsewire-api
JWT_AUDIENCE=pulsewire-client
JWT_ACCESS_EXPIRES_IN=15m
JWT_REFRESH_EXPIRES_DAYS=7

# Email OTP (Brevo)
OTP_HMAC_SECRET=
OTP_EXPIRY_MINUTES=5
OTP_RESEND_COOLDOWN_SECONDS=60
OTP_MAX_ATTEMPTS=5
BREVO_API_KEY=
BREVO_SENDER_EMAIL=
BREVO_SENDER_NAME=PulseWire

# Google OAuth 2.0 / OIDC
GOOGLE_CLIENT_ID=
GOOGLE_CLIENT_SECRET=
GOOGLE_CALLBACK_URL=http://localhost:5000/api/auth/google/callback
OAUTH_TX_SECRET=
```

---

## 8. Recommended Implementation Sequence & Testing Requirements

1. **Stage 1 — Config, Zod Validation & Dependencies:**
   - Install `zod`, `cookie-parser`, `bcryptjs`, `jsonwebtoken`, `express-rate-limit`, `google-auth-library` (and types). Extend `env.ts` and `app.ts` (`cookie-parser`).
   - *Tests:* Env validation unit tests (reject missing/short JWT secrets in auth mode, validate defaults).
2. **Stage 2 — Auth Indexes & User/Token/OTP Repositories:**
   - Create `src/models/` types & index bootstrap (`users`, `refresh_tokens`, `email_verification_otps`) without altering `bookmarks`/`reading_history`.
   - *Tests:* Mocked MongoDB unit tests verifying index creation & projection stripping (`passwordHash` never returned).
3. **Stage 3 — JWT Service, Refresh Rotation & Auth Middleware:**
   - Implement `jwt.service.ts`, `token.service.ts` (SHA-256 hashing, family rotation, atomic reuse detection), and `auth.middleware.ts`.
   - *Tests:* Unit + Supertest tests for valid Bearer token, expired token `401`, refresh rotation, and reuse detection revoking whole `familyId`.
4. **Stage 4 — Brevo OTP Service & Local Auth Endpoints (`/signup`, `/verify-email`, `/resend-otp`, `/login`, `/refresh`, `/logout`):**
   - Implement `otp.service.ts`, `brevo.service.ts`, `auth.controller.ts`, `auth.routes.ts` + `express-rate-limit`.
   - *Tests:* Mocked DB + mocked Brevo HTTP tests covering signup, 6-digit OTP verify, wrong OTP attempt limit (`5`), 60s resend cooldown (`429`), Brevo `503` rollback/error, login unverified `403`, login verified `200`, logout revocation.
5. **Stage 5 — Google OAuth / OIDC Endpoints (`/google`, `/google/callback`):**
   - Implement `oauth.service.ts` with `state`, PKCE `S256`, `verifyIdToken`, and account linking rules.
   - *Tests:* Mocked `OAuth2Client` tests for `state` mismatch, unverified Google `email_verified=false` rejection, new Google user creation, and verified local account linking.
6. **Stage 6 — Profile & Preferences Endpoints (`GET /api/auth/me`, `PATCH /api/users/me`, `PATCH /api/users/me/preferences`):**
   - Implement `users.controller.ts` and `users.routes.ts` guarded by `authMiddleware`.
   - *Tests:* Supertest tests for `401` unauthenticated access, strict validation rejecting immutable fields (`email`/`isEmailVerified`), and valid profile/preferences updates.

---

## 9. Approved Architectural Decisions (Finalized)

1. **Google OAuth Callback Token Handoff:**
   - Set the `HttpOnly` refresh token cookie, redirect to `${FRONTEND_URL}/auth/callback`, and have React call `POST /api/auth/refresh` to obtain the short-lived `accessToken` in memory. Never place tokens in URL query strings or hash fragments.
2. **Google OAuth Collision with Unverified Local Account:**
   - Only after successful Google ID token and `email_verified === true` validation: preserve the existing user `_id`, attach `googleId`, set `passwordHash = null`, set `authProviders = ["google"]`, mark `isEmailVerified = true`, and invalidate any pending OTP.
3. **Unverified Local Signup (`POST /api/auth/signup`):**
   - Allow updating `name` and `passwordHash` for existing unverified local accounts, respect the `60s` resend cooldown, and invalidate the previous OTP before issuing a new one. Never modify verified accounts through this flow (`409 Conflict`).
4. **Password Hashing:**
   - Use **`bcryptjs`** exclusively with cost factor `12`.
5. **User Preferences Schema:**
   - Store and validate `preferredCategories`, `defaultCategory`, `preferredTopics`, `theme` (`"light" | "dark" | "system"`), and `summaryLength` (`"short" | "medium" | "detailed"`).
6. **Cookie Policy:**
   - Initial same-site / reverse proxy deployment enforces `httpOnly: true`, `sameSite: "lax"`, `secure: NODE_ENV === "production"`, `path: "/api/auth"`, and `maxAge: 7 days` via validated configuration (never weakened by arbitrary env overrides like `COOKIE_SECURE=false`). Future cross-site deployments must explicitly require HTTPS, `SameSite=None; Secure=true`, strict allowed-origin validation, and CSRF protection on cookie-backed state-changing endpoints.

---

## 10. Final Approval Status

- **All six architectural decisions above are approved by the project owner.**
- **No unresolved design decisions remain.**
- **Scope boundaries remain unchanged:** no RBAC, no legacy `demo-user-01` data migration, and existing `bookmarks` / `reading_history` index names and article ID hashing remain preserved. Ready for Stage 1 implementation when authorized.
