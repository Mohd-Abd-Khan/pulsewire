import { ClientSession, Db, ObjectId } from "mongodb";
import { getDatabase } from "../config/database";
import {
  EMAIL_VERIFICATION_OTPS_COLLECTION,
  EmailVerificationOtpDocument,
  OtpPurpose,
} from "../models/emailVerificationOtp.model";
import { normalizeEmail } from "../models/user.model";

export interface OtpRepositoryOptions {
  db?: Db;
  session?: ClientSession;
}

export interface UpsertOtpInput {
  userId: string;
  email: string;
  purpose?: OtpPurpose;
  otpHash: string;
  maxAttempts?: number;
  lastSentAt?: Date;
  expiresAt: Date;
  incrementResendCount?: boolean;
}

async function resolveDb(options?: OtpRepositoryOptions): Promise<Db> {
  return options?.db ?? getDatabase();
}

function parseObjectId(otpId: string | ObjectId): ObjectId | null {
  if (otpId instanceof ObjectId) {
    return otpId;
  }
  if (typeof otpId !== "string" || !ObjectId.isValid(otpId)) {
    return null;
  }
  return new ObjectId(otpId);
}

export async function findOtpByUserAndPurpose(
  userId: string,
  purpose: OtpPurpose = "email_verification",
  options?: OtpRepositoryOptions
): Promise<EmailVerificationOtpDocument | null> {
  const db = await resolveDb(options);
  return db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .findOne(
      { userId, purpose },
      options?.session ? { session: options.session } : undefined
    );
}

export async function findOtpByEmailAndPurpose(
  email: string,
  purpose: OtpPurpose = "email_verification",
  options?: OtpRepositoryOptions
): Promise<EmailVerificationOtpDocument | null> {
  if (typeof email !== "string" || email.trim().length === 0) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .findOne(
      { email: normalizeEmail(email), purpose },
      options?.session ? { session: options.session } : undefined
    );
}

/**
 * Creates or replaces the single active OTP document for (userId, purpose).
 * Resets attemptCount to 0 and updates otpHash, lastSentAt, and expiresAt.
 */
export async function upsertOtp(
  input: UpsertOtpInput,
  options?: OtpRepositoryOptions
): Promise<EmailVerificationOtpDocument | null> {
  const db = await resolveDb(options);
  const purpose = input.purpose ?? "email_verification";
  const now = input.lastSentAt ?? new Date();
  const maxAttempts = input.maxAttempts ?? 5;

  return db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .findOneAndUpdate(
      { userId: input.userId, purpose },
      {
        $set: {
          email: normalizeEmail(input.email),
          otpHash: input.otpHash,
          attemptCount: 0,
          maxAttempts,
          lastSentAt: now,
          expiresAt: input.expiresAt,
        },
        $inc: {
          resendCount: input.incrementResendCount ? 1 : 0,
        },
        $setOnInsert: {
          createdAt: now,
        },
      },
      {
        upsert: true,
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function incrementOtpAttemptCount(
  otpId: string | ObjectId,
  maxAttempts: number,
  now: Date = new Date(),
  options?: OtpRepositoryOptions
): Promise<EmailVerificationOtpDocument | null> {
  const objectId = parseObjectId(otpId);
  if (!objectId) {
    return null;
  }

  const db = await resolveDb(options);
  return db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .findOneAndUpdate(
      {
        _id: objectId,
        attemptCount: { $lt: maxAttempts },
        expiresAt: { $gt: now },
      },
      {
        $inc: { attemptCount: 1 },
      },
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function deleteOtpById(
  otpId: string | ObjectId,
  options?: OtpRepositoryOptions
): Promise<boolean> {
  const objectId = parseObjectId(otpId);
  if (!objectId) {
    return false;
  }

  const db = await resolveDb(options);
  const result = await db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .deleteOne(
      { _id: objectId },
      options?.session ? { session: options.session } : undefined
    );

  return result.deletedCount === 1;
}

export async function deleteOtpByUserAndPurpose(
  userId: string,
  purpose: OtpPurpose = "email_verification",
  options?: OtpRepositoryOptions
): Promise<boolean> {
  const db = await resolveDb(options);
  const result = await db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .deleteOne(
      { userId, purpose },
      options?.session ? { session: options.session } : undefined
    );

  return result.deletedCount === 1;
}

export interface AcquireOtpLockInput {
  userId: string;
  email: string;
  purpose?: OtpPurpose;
  maxAttempts: number;
  now: Date;
  cooldownCutoff: Date;
  oneHourAgo: Date;
  maxResendsPerHour: number;
  lockUntil: Date;
}

export interface AcquiredOtpReservation {
  doc: EmailVerificationOtpDocument;
  isPlaceholder: boolean;
}

export async function acquireOtpSendReservation(
  input: AcquireOtpLockInput,
  options?: OtpRepositoryOptions
): Promise<AcquiredOtpReservation | null> {
  const db = await resolveDb(options);
  const col = db.collection<EmailVerificationOtpDocument>(
    EMAIL_VERIFICATION_OTPS_COLLECTION
  );
  const purpose = input.purpose ?? "email_verification";
  const normalizedEmail = normalizeEmail(input.email);

  const existing = await col.findOne({ userId: input.userId, purpose });
  if (!existing) {
    const placeholder: EmailVerificationOtpDocument = {
      _id: new ObjectId(),
      userId: input.userId,
      email: normalizedEmail,
      purpose,
      otpHash: "",
      attemptCount: 0,
      maxAttempts: input.maxAttempts,
      resendCount: 0,
      resendWindowStart: input.now,
      pendingSendLockUntil: input.lockUntil,
      lastSentAt: new Date(0),
      expiresAt: input.now,
      createdAt: input.now,
    };

    try {
      await col.insertOne(placeholder);
      return { doc: placeholder, isPlaceholder: true };
    } catch (err) {
      const mongoCode = (err as { code?: number })?.code;
      if (mongoCode !== 11000) {
        throw err;
      }
      // Concurrent insert raced; fall through to conditional lock on existing doc
    }
  }

  const locked = await col.findOneAndUpdate(
    {
      userId: input.userId,
      purpose,
      $and: [
        {
          $or: [
            { pendingSendLockUntil: null },
            { pendingSendLockUntil: { $exists: false } },
            { pendingSendLockUntil: { $lte: input.now } },
          ],
        },
        {
          $or: [
            { otpHash: "" },
            { lastSentAt: { $lte: input.cooldownCutoff } },
          ],
        },
        {
          $or: [
            { otpHash: "" },
            { resendWindowStart: { $lte: input.oneHourAgo } },
            { resendWindowStart: { $exists: false } },
            { resendCount: { $lt: input.maxResendsPerHour } },
          ],
        },
      ],
    },
    {
      $set: {
        pendingSendLockUntil: input.lockUntil,
      },
    },
    {
      returnDocument: "after",
    }
  );

  if (!locked) {
    return null;
  }

  return {
    doc: locked,
    isPlaceholder: locked.otpHash === "",
  };
}

export async function commitSentOtp(
  input: {
    userId: string;
    email: string;
    purpose?: OtpPurpose;
    otpHash: string;
    maxAttempts: number;
    lastSentAt: Date;
    expiresAt: Date;
    resendCount: number;
    resendWindowStart: Date;
  },
  options?: OtpRepositoryOptions
): Promise<EmailVerificationOtpDocument | null> {
  const db = await resolveDb(options);
  const purpose = input.purpose ?? "email_verification";

  return db
    .collection<EmailVerificationOtpDocument>(EMAIL_VERIFICATION_OTPS_COLLECTION)
    .findOneAndUpdate(
      { userId: input.userId, purpose },
      {
        $set: {
          email: normalizeEmail(input.email),
          otpHash: input.otpHash,
          attemptCount: 0,
          maxAttempts: input.maxAttempts,
          lastSentAt: input.lastSentAt,
          expiresAt: input.expiresAt,
          resendCount: input.resendCount,
          resendWindowStart: input.resendWindowStart,
          pendingSendLockUntil: null,
        },
      },
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function releaseOtpSendReservation(
  userId: string,
  isPlaceholder: boolean,
  purpose: OtpPurpose = "email_verification",
  options?: OtpRepositoryOptions
): Promise<void> {
  const db = await resolveDb(options);
  const col = db.collection<EmailVerificationOtpDocument>(
    EMAIL_VERIFICATION_OTPS_COLLECTION
  );

  if (isPlaceholder) {
    await col.deleteOne({ userId, purpose, otpHash: "" });
    return;
  }

  await col.updateOne(
    { userId, purpose },
    { $set: { pendingSendLockUntil: null } }
  );
}
