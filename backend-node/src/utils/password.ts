import bcrypt from "bcryptjs";
import { AppError } from "./AppError";

export const BCRYPT_COST_FACTOR = 12;
const MIN_PASSWORD_LENGTH = 8;
const MAX_PASSWORD_LENGTH = 128;

export async function hashPassword(plainPassword: string): Promise<string> {
  if (
    typeof plainPassword !== "string" ||
    plainPassword.trim().length === 0 ||
    plainPassword.length < MIN_PASSWORD_LENGTH ||
    plainPassword.length > MAX_PASSWORD_LENGTH
  ) {
    throw new AppError(
      `Password must be between ${MIN_PASSWORD_LENGTH} and ${MAX_PASSWORD_LENGTH} characters.`,
      400
    );
  }

  return bcrypt.hash(plainPassword, BCRYPT_COST_FACTOR);
}

export async function comparePassword(
  plainPassword: string,
  passwordHash: string
): Promise<boolean> {
  if (
    typeof plainPassword !== "string" ||
    typeof passwordHash !== "string" ||
    plainPassword.length === 0 ||
    passwordHash.length === 0
  ) {
    return false;
  }

  try {
    return await bcrypt.compare(plainPassword, passwordHash);
  } catch {
    return false;
  }
}
