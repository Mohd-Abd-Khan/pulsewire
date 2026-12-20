import { ObjectId } from "mongodb";

export const REFRESH_TOKENS_COLLECTION = "refresh_tokens";

export type RefreshTokenRevokedReason =
  | "rotated"
  | "logout"
  | "reuse_detected"
  | "password_changed";

export interface RefreshTokenDocument {
  _id: ObjectId;
  userId: string;
  familyId: string;
  tokenHash: string;
  expiresAt: Date;
  revokedAt: Date | null;
  revokedReason: RefreshTokenRevokedReason | null;
  replacedByTokenHash: string | null;
  userAgent: string | null;
  ipAddress: string | null;
  createdAt: Date;
}
