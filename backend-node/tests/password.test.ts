import bcrypt from "bcryptjs";
import { AppError } from "../src/utils/AppError";
import {
  BCRYPT_COST_FACTOR,
  comparePassword,
  hashPassword,
} from "../src/utils/password";

describe("Password Utilities", () => {
  it("hashes password with bcryptjs cost factor 12 and verifies matching password", async () => {
    const plain = "PulseWirePass123";
    const hash = await hashPassword(plain);

    expect(hash).not.toBe(plain);
    expect(bcrypt.getRounds(hash)).toBe(BCRYPT_COST_FACTOR);
    expect(await comparePassword(plain, hash)).toBe(true);
  });

  it("rejects incorrect passwords and invalid comparison inputs safely", async () => {
    const hash = await hashPassword("CorrectPass99");

    expect(await comparePassword("WrongPass99", hash)).toBe(false);
    expect(await comparePassword("", hash)).toBe(false);
    expect(await comparePassword("CorrectPass99", "")).toBe(false);
    expect(await comparePassword("CorrectPass99", "not-a-valid-hash")).toBe(
      false
    );
  });

  it("rejects invalid or out-of-range passwords before hashing", async () => {
    await expect(hashPassword("")).rejects.toBeInstanceOf(AppError);
    await expect(hashPassword("short1")).rejects.toBeInstanceOf(AppError);
    await expect(hashPassword("a".repeat(129))).rejects.toBeInstanceOf(
      AppError
    );
  });
});
