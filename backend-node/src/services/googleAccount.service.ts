import type { ClientSession, Db, MongoClient } from "mongodb";
import { getDatabase, getMongoClient } from "../config/database";
import { AuthProvider, UserDocument } from "../models/user.model";
import { deleteOtpByUserAndPurpose } from "../repositories/otp.repository";
import {
  createUser,
  findUserByEmail,
  findUserByGoogleId,
  findUserById,
  updateUserById,
} from "../repositories/user.repository";
import { AppError } from "../utils/AppError";
import { ValidatedGoogleIdentity } from "./googleOAuth.service";
import { isUserEligibleToAuthenticate } from "./jwt.service";

export interface GoogleAccountServiceDeps {
  db?: Db;
  client?: MongoClient;
  now?: () => Date;
}

class GoogleIdentityConflictError extends AppError {
  constructor(message: string) {
    super(message, 409);
  }
}

function isDuplicateKeyError(err: unknown): boolean {
  if (typeof err !== "object" || err === null) {
    return false;
  }
  if ((err as { code?: number }).code === 11000) {
    return true;
  }
  return err instanceof AppError && err.statusCode === 409;
}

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
  deps: GoogleAccountServiceDeps | undefined,
  work: (session: ClientSession) => Promise<T>
): Promise<T> {
  const client = deps?.client ?? (await getMongoClient());
  const session = client.startSession();

  try {
    return await session.withTransaction(async () => work(session));
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    if (isDuplicateKeyError(err)) {
      throw err;
    }
    if (isTransactionUnsupportedError(err)) {
      throw new AppError(
        "Database transactions are required for account resolution and are currently unavailable.",
        503,
        false
      );
    }
    throw new AppError(
      "Unable to complete Google account resolution right now.",
      503,
      false
    );
  } finally {
    await session.endSession();
  }
}

async function updateExistingGoogleAccount(
  existing: UserDocument,
  identity: ValidatedGoogleIdentity,
  now: Date,
  db: Db
): Promise<UserDocument> {
  if (!isUserEligibleToAuthenticate(existing)) {
    throw new AppError("Account is not eligible to authenticate.", 403);
  }

  const updateAvatar =
    !existing.avatarUrl && identity.avatarUrl ? identity.avatarUrl : undefined;

  const updated = await updateUserById(
    existing._id,
    {
      lastLoginAt: now,
      ...(updateAvatar !== undefined ? { avatarUrl: updateAvatar } : {}),
    },
    { db }
  );

  if (!updated) {
    throw new AppError("Unable to update Google account.", 500, false);
  }

  return updated;
}

async function linkVerifiedLocalAccount(
  existing: UserDocument,
  identity: ValidatedGoogleIdentity,
  now: Date,
  db: Db,
  session?: ClientSession
): Promise<UserDocument> {
  if (existing.googleId && existing.googleId !== identity.googleId) {
    throw new GoogleIdentityConflictError(
      "This email is already linked to a different Google account."
    );
  }

  const nextProviders: AuthProvider[] = existing.authProviders.includes(
    "google"
  )
    ? [...existing.authProviders]
    : [...existing.authProviders, "google"];

  const updateAvatar =
    !existing.avatarUrl && identity.avatarUrl ? identity.avatarUrl : undefined;

  const updated = await updateUserById(
    existing._id,
    {
      googleId: identity.googleId,
      authProviders: nextProviders,
      lastLoginAt: now,
      ...(updateAvatar !== undefined ? { avatarUrl: updateAvatar } : {}),
    },
    { db, session }
  );

  if (!updated) {
    throw new AppError("Unable to link Google identity to account.", 500, false);
  }

  return updated;
}

async function convertUnverifiedLocalAccount(
  existing: UserDocument,
  identity: ValidatedGoogleIdentity,
  now: Date,
  db: Db,
  deps?: GoogleAccountServiceDeps
): Promise<UserDocument | null> {
  if (identity.emailVerified !== true) {
    throw new AppError(
      "Google account email must be verified before linking.",
      403
    );
  }

  return runInTransaction(deps, async (session) => {
    const current = await findUserById(existing._id, { db, session });
    if (!current) {
      return null;
    }

    if (current.isEmailVerified) {
      return linkVerifiedLocalAccount(current, identity, now, db, session);
    }

    const updateAvatar =
      !current.avatarUrl && identity.avatarUrl ? identity.avatarUrl : undefined;

    const updated = await updateUserById(
      current._id,
      {
        googleId: identity.googleId,
        passwordHash: null,
        authProviders: ["google"],
        isEmailVerified: true,
        lastLoginAt: now,
        ...(updateAvatar !== undefined ? { avatarUrl: updateAvatar } : {}),
      },
      { db, session }
    );

    if (!updated) {
      throw new AppError("Unable to verify Google-linked account.", 500, false);
    }

    await deleteOtpByUserAndPurpose(
      current._id.toHexString(),
      "email_verification",
      { db, session }
    );

    return updated;
  });
}

async function resolveAccountAttempt(
  identity: ValidatedGoogleIdentity,
  now: Date,
  db: Db,
  deps?: GoogleAccountServiceDeps
): Promise<UserDocument> {
  // Case A — Existing Google account matched by googleId
  const byGoogleId = await findUserByGoogleId(identity.googleId, { db });
  if (byGoogleId) {
    return updateExistingGoogleAccount(byGoogleId, identity, now, db);
  }

  // Case B & Case C — Existing account matched by normalized email
  const byEmail = await findUserByEmail(identity.email, { db });
  if (byEmail) {
    if (byEmail.isEmailVerified) {
      return linkVerifiedLocalAccount(byEmail, identity, now, db);
    }

    const converted = await convertUnverifiedLocalAccount(
      byEmail,
      identity,
      now,
      db,
      deps
    );
    if (converted) {
      return converted;
    }
  }

  // Case D — New Google account
  return createUser(
    {
      email: identity.email,
      name: identity.name,
      avatarUrl: identity.avatarUrl,
      passwordHash: null,
      authProviders: ["google"],
      googleId: identity.googleId,
      isEmailVerified: true,
      lastLoginAt: now,
    },
    { db }
  );
}

/**
 * Resolves a validated Google OIDC identity against PulseWire user records:
 * - Case A: Existing Google account (login + safe profile/timestamp update)
 * - Case B: Existing verified local account (links googleId while preserving passwordHash & user ID)
 * - Case C: Existing unverified local account (transactionally converts to Google-only & deletes pending OTP)
 * - Case D: New Google account (creates verified user with default preferences)
 * Safely handles duplicate-key concurrency races without weakening unique indexes.
 */
export async function resolveGoogleAccount(
  identity: ValidatedGoogleIdentity,
  deps?: GoogleAccountServiceDeps
): Promise<UserDocument> {
  const db = deps?.db ?? (await getDatabase());
  const now = deps?.now ? deps.now() : new Date();

  try {
    return await resolveAccountAttempt(identity, now, db, deps);
  } catch (err) {
    if (err instanceof GoogleIdentityConflictError) {
      throw err;
    }
    if (!isDuplicateKeyError(err)) {
      throw err;
    }

    // Concurrent callback lost unique-index race; resolve cleanly once against persisted record.
    return resolveAccountAttempt(identity, now, db, deps);
  }
}
