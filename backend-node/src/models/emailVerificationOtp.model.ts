import { ObjectId } from "mongodb";

export const EMAIL_VERIFICATION_OTPS_COLLECTION = "email_verification_otps";

export type OtpPurpose = "email_verification";

export interface EmailVerificationOtpDocument {
  _id: ObjectId;
  userId: string;
  email: string;
  purpose: OtpPurpose;
  otpHash: string;
  attemptCount: number;
  maxAttempts: number;
  resendCount: number;
  resendWindowStart?: Date;
  pendingSendLockUntil?: Date | null;
  lastSentAt: Date;
  expiresAt: Date;
  createdAt: Date;
}
