import { ClientSession, Db, MongoClient, ObjectId } from "mongodb";
import { loadEnvConfig } from "../src/config/env";
import { EmailVerificationOtpDocument } from "../src/models/emailVerificationOtp.model";
import { DEFAULT_USER_PREFERENCES, UserDocument } from "../src/models/user.model";
import {
  issueAndSendVerificationOtp,
  verifyEmailWithOtp,
} from "../src/services/otp.service";
import { AppError } from "../src/utils/AppError";
import { verifyOtpHash } from "../src/utils/otp";

export function createOtpFlowMongoMock(initialUsers: UserDocument[] = []) {
  const users = new Map<string, UserDocument>();
  for (const u of initialUsers) {
    users.set(u._id.toHexString(), { ...u });
  }
  let otps: EmailVerificationOtpDocument[] = [];
  let commitCount = 0;
  let abortCount = 0;
  let failNextUserUpdate = false;

  const matches = (
    doc: Record<string, unknown>,
    filter: Record<string, unknown>
  ): boolean => {
    for (const [key, val] of Object.entries(filter)) {
      if (key === "$and" && Array.isArray(val)) {
        if (!val.every((clause) => matches(doc, clause as Record<string, unknown>))) {
          return false;
        }
        continue;
      }
      if (key === "$or" && Array.isArray(val)) {
        if (!val.some((clause) => matches(doc, clause as Record<string, unknown>))) {
          return false;
        }
        continue;
      }

      const actual = doc[key];
      if (key === "_id" && val instanceof ObjectId) {
        if (!(actual instanceof ObjectId) || !actual.equals(val)) return false;
        continue;
      }

      if (
        val !== null &&
        typeof val === "object" &&
        !(val instanceof Date) &&
        !(val instanceof ObjectId)
      ) {
        const op = val as {
          $lte?: Date | number;
          $lt?: number | Date;
          $gt?: Date | number;
          $exists?: boolean;
        };
        if (op.$exists === false && actual !== undefined) return false;
        if (op.$exists === true && actual === undefined) return false;
        if (op.$lte !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$lte instanceof Date ? op.$lte.getTime() : Number(op.$lte);
          if (Number.isNaN(a) || !(a <= b)) return false;
        }
        if (op.$lt !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$lt instanceof Date ? op.$lt.getTime() : Number(op.$lt);
          if (Number.isNaN(a) || !(a < b)) return false;
        }
        if (op.$gt !== undefined) {
          const a = actual instanceof Date ? actual.getTime() : Number(actual);
          const b = op.$gt instanceof Date ? op.$gt.getTime() : Number(op.$gt);
          if (Number.isNaN(a) || !(a > b)) return false;
        }
        continue;
      }

      if (val === null) {
        if (actual !== null && actual !== undefined) return false;
      } else if (actual !== val) {
        return false;
      }
    }
    return true;
  };

  const db = {
    collection: jest.fn((name: string) => {
      if (name === "users") {
        return {
          findOne: jest.fn(async (filter: { _id?: ObjectId; email?: string }) => {
            if (filter._id) {
              const u = users.get(filter._id.toHexString());
              return u ? { ...u } : null;
            }
            if (filter.email) {
              for (const u of users.values()) {
                if (u.email === filter.email) return { ...u };
              }
            }
            return null;
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: { _id: ObjectId },
              update: { $set?: Partial<UserDocument> }
            ) => {
              if (failNextUserUpdate) {
                failNextUserUpdate = false;
                throw new Error("Simulated user update failure");
              }
              const existing = users.get(filter._id.toHexString());
              if (!existing) return null;
              const updated = { ...existing, ...(update.$set ?? {}) };
              users.set(filter._id.toHexString(), updated);
              return { ...updated };
            }
          ),
        };
      }

      if (name === "email_verification_otps") {
        return {
          findOne: jest.fn(async (filter: Record<string, unknown>) => {
            const found = otps.find((d) =>
              matches(d as unknown as Record<string, unknown>, filter)
            );
            return found ? { ...found } : null;
          }),
          insertOne: jest.fn(async (doc: EmailVerificationOtpDocument) => {
            const dup = otps.find(
              (d) => d.userId === doc.userId && d.purpose === doc.purpose
            );
            if (dup) {
              const err = new Error("E11000") as Error & { code?: number };
              err.code = 11000;
              throw err;
            }
            otps.push({ ...doc });
            return { acknowledged: true };
          }),
          findOneAndUpdate: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: {
                $set?: Partial<EmailVerificationOtpDocument>;
                $inc?: Record<string, number>;
              }
            ) => {
              const idx = otps.findIndex((d) =>
                matches(d as unknown as Record<string, unknown>, filter)
              );
              if (idx === -1) return null;
              const next = { ...otps[idx], ...(update.$set ?? {}) };
              if (update.$inc) {
                for (const [k, delta] of Object.entries(update.$inc)) {
                  const cur = Number(
                    (next as unknown as Record<string, unknown>)[k] ?? 0
                  );
                  (next as unknown as Record<string, unknown>)[k] = cur + delta;
                }
              }
              otps[idx] = next;
              return { ...next };
            }
          ),
          updateOne: jest.fn(
            async (
              filter: Record<string, unknown>,
              update: { $set?: Partial<EmailVerificationOtpDocument> }
            ) => {
              const idx = otps.findIndex((d) =>
                matches(d as unknown as Record<string, unknown>, filter)
              );
              if (idx === -1) return { modifiedCount: 0 };
              otps[idx] = { ...otps[idx], ...(update.$set ?? {}) };
              return { modifiedCount: 1 };
            }
          ),
          deleteOne: jest.fn(async (filter: Record<string, unknown>) => {
            const idx = otps.findIndex((d) =>
              matches(d as unknown as Record<string, unknown>, filter)
            );
            if (idx === -1) return { deletedCount: 0 };
            otps.splice(idx, 1);
            return { deletedCount: 1 };
          }),
        };
      }

      throw new Error(`Unexpected collection: ${name}`);
    }),
  } as unknown as Db;

  const client = {
    startSession: jest.fn(() => {
      const session = {
        withTransaction: jest.fn(async (fn: () => Promise<unknown>) => {
          const usersSnapshot = new Map(
            Array.from(users.entries()).map(([k, v]) => [k, { ...v }])
          );
          const otpsSnapshot = otps.map((o) => ({ ...o }));
          try {
            const res = await fn();
            commitCount += 1;
            return res;
          } catch (err) {
            users.clear();
            for (const [k, v] of usersSnapshot.entries()) {
              users.set(k, v);
            }
            otps = otpsSnapshot;
            abortCount += 1;
            throw err;
          }
        }),
        endSession: jest.fn(async () => undefined),
      } as unknown as ClientSession;
      return session;
    }),
  } as unknown as MongoClient;

  return {
    db,
    client,
    getOtps: () => otps.map((o) => ({ ...o })),
    getUser: (id: string) => users.get(id),
    getTxCounts: () => ({ commitCount, abortCount }),
    setFailNextUserUpdate: (flag: boolean) => {
      failNextUserUpdate = flag;
    },
  };
}

describe("OTP Service Lifecycle, Cooldown, Hourly Cap & Delivery Failure Safety", () => {
  const config = loadEnvConfig({
    OTP_HMAC_SECRET: "otp-hmac-secret-minimum-32-characters-01",
    OTP_EXPIRY_MINUTES: "5",
    OTP_RESEND_COOLDOWN_SECONDS: "60",
    OTP_MAX_ATTEMPTS: "5",
    BREVO_API_KEY: "xkeysib-test-key",
    BREVO_SENDER_EMAIL: "noreply@pulsewire.example",
    BREVO_SENDER_NAME: "PulseWire",
  });

  const user: UserDocument = {
    _id: new ObjectId("6751abc1234567890abcdef1"),
    email: "aarav@example.com",
    name: "Aarav",
    avatarUrl: null,
    passwordHash: "$2b$12$hash",
    authProviders: ["local"],
    googleId: null,
    isEmailVerified: false,
    preferences: { ...DEFAULT_USER_PREFERENCES },
    lastLoginAt: null,
    createdAt: new Date("2026-12-05T10:00:00.000Z"),
    updatedAt: new Date("2026-12-05T10:00:00.000Z"),
  };

  it("issues OTP storing only HMAC hash and verifies successfully inside a transaction", async () => {
    const now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => now,
        generateOtp: () => "482910",
      }
    );

    const otps = mongo.getOtps();
    expect(otps).toHaveLength(1);
    expect(otps[0].otpHash).not.toBe("482910");
    expect(verifyOtpHash(user.email, "482910", otps[0].otpHash, config)).toBe(true);

    const verified = await verifyEmailWithOtp(user.email, "482910", {
      db: mongo.db,
      client: mongo.client,
      config,
      now: () => new Date("2026-12-05T10:02:00.000Z"),
    });

    expect(verified.isEmailVerified).toBe(true);
    expect(mongo.getOtps()).toHaveLength(0);
    expect(mongo.getTxCounts()).toEqual({ commitCount: 1, abortCount: 0 });
  });

  it("increments attemptCount on mismatch and locks at 5 failed attempts", async () => {
    let now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => now,
        generateOtp: () => "111222",
      }
    );

    now = new Date("2026-12-05T10:01:00.000Z");
    for (let i = 1; i <= 4; i += 1) {
      await expect(
        verifyEmailWithOtp(user.email, "999999", {
          db: mongo.db,
          client: mongo.client,
          config,
          now: () => now,
        })
      ).rejects.toMatchObject({ statusCode: 400 });
      expect(mongo.getOtps()[0].attemptCount).toBe(i);
    }

    // 5th wrong attempt triggers 429 lock
    await expect(
      verifyEmailWithOtp(user.email, "999999", {
        db: mongo.db,
        client: mongo.client,
        config,
        now: () => now,
      })
    ).rejects.toMatchObject({ statusCode: 429 });

    // Even right OTP is rejected once locked
    await expect(
      verifyEmailWithOtp(user.email, "111222", {
        db: mongo.db,
        client: mongo.client,
        config,
        now: () => now,
      })
    ).rejects.toMatchObject({ statusCode: 429 });

    // Replacement OTP resets attemptCount to 0 and unlocks
    now = new Date("2026-12-05T10:02:05.000Z");
    await issueAndSendVerificationOtp(
      user,
      { isResend: true },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => now,
        generateOtp: () => "333444",
      }
    );
    expect(mongo.getOtps()[0].attemptCount).toBe(0);
    const verified = await verifyEmailWithOtp(user.email, "333444", {
      db: mongo.db,
      client: mongo.client,
      config,
      now: () => now,
    });
    expect(verified.isEmailVerified).toBe(true);
  });

  it("rejects expired OTPs cleanly", async () => {
    const t0 = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => t0,
        generateOtp: () => "123456",
      }
    );

    await expect(
      verifyEmailWithOtp(user.email, "123456", {
        db: mongo.db,
        client: mongo.client,
        config,
        now: () => new Date("2026-12-05T10:05:00.000Z"),
      })
    ).rejects.toMatchObject({ statusCode: 400 });
  });

  it("enforces 60-second cooldown and 5/hour resend cap", async () => {
    let now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
    );

    // Within 60s -> 429
    now = new Date("2026-12-05T10:00:30.000Z");
    await expect(
      issueAndSendVerificationOtp(
        user,
        { isResend: true },
        { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
      )
    ).rejects.toMatchObject({ statusCode: 429 });

    // 5 resends spaced > 60s succeed
    for (let r = 1; r <= 5; r += 1) {
      now = new Date(now.getTime() + 65 * 1000);
      await issueAndSendVerificationOtp(
        user,
        { isResend: true },
        { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
      );
      expect(mongo.getOtps()[0].resendCount).toBe(r);
    }

    // 6th resend within same hour -> 429
    now = new Date(now.getTime() + 65 * 1000);
    await expect(
      issueAndSendVerificationOtp(
        user,
        { isResend: true },
        { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
      )
    ).rejects.toMatchObject({ statusCode: 429 });
  });

  it("preserves prior valid OTP and avoids cooldown/resend penalty when Brevo fails", async () => {
    let now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;
    const failFetch = jest.fn(async () => ({ ok: false, status: 500 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => now,
        generateOtp: () => "111111",
      }
    );

    // 65s later, replacement send fails at Brevo
    now = new Date("2026-12-05T10:01:05.000Z");
    await expect(
      issueAndSendVerificationOtp(
        user,
        { isResend: true },
        {
          db: mongo.db,
          client: mongo.client,
          config,
          fetchFn: failFetch,
          now: () => now,
          generateOtp: () => "222222",
        }
      )
    ).rejects.toMatchObject({ statusCode: 503 });

    // Resend count and lastSentAt remain untouched, and immediate retry succeeds
    expect(mongo.getOtps()[0].resendCount).toBe(0);
    expect(mongo.getOtps()[0].lastSentAt).toEqual(
      new Date("2026-12-05T10:00:00.000Z")
    );
    expect(
      verifyOtpHash(user.email, "111111", mongo.getOtps()[0].otpHash, config)
    ).toBe(true);

    // Immediate retry 1 second later succeeds (no cooldown penalty from failed send)
    now = new Date("2026-12-05T10:01:06.000Z");
    await expect(
      issueAndSendVerificationOtp(
        user,
        { isResend: true },
        {
          db: mongo.db,
          client: mongo.client,
          config,
          fetchFn: okFetch,
          now: () => now,
          generateOtp: () => "222222",
        }
      )
    ).resolves.toMatchObject({ otpExpiresInSeconds: 300 });
  });

  it("blocks concurrent resend requests so cooldown and hourly limits cannot be bypassed", async () => {
    let now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
    );

    now = new Date("2026-12-05T10:01:05.000Z");
    let releaseSlowFetch!: () => void;
    const slowFetch = jest.fn(
      () =>
        new Promise<{ ok: boolean; status: number }>((resolve) => {
          releaseSlowFetch = () => resolve({ ok: true, status: 201 });
        })
    ) as unknown as typeof fetch;

    const first = issueAndSendVerificationOtp(
      user,
      { isResend: true },
      { db: mongo.db, client: mongo.client, config, fetchFn: slowFetch, now: () => now }
    );

    // Wait a microtask so first acquires the atomic reservation lock
    await new Promise((r) => setImmediate(r));

    const second = issueAndSendVerificationOtp(
      user,
      { isResend: true },
      { db: mongo.db, client: mongo.client, config, fetchFn: okFetch, now: () => now }
    );

    await expect(second).rejects.toMatchObject({ statusCode: 429 });
    releaseSlowFetch();
    await expect(first).resolves.toBeDefined();
    expect(mongo.getOtps()[0].resendCount).toBe(1);
  });

  it("rolls back user activation and OTP deletion if verification transaction fails", async () => {
    const now = new Date("2026-12-05T10:00:00.000Z");
    const mongo = createOtpFlowMongoMock([user]);
    const okFetch = jest.fn(async () => ({ ok: true, status: 201 })) as unknown as typeof fetch;

    await issueAndSendVerificationOtp(
      user,
      { isResend: false },
      {
        db: mongo.db,
        client: mongo.client,
        config,
        fetchFn: okFetch,
        now: () => now,
        generateOtp: () => "777888",
      }
    );

    mongo.setFailNextUserUpdate(true);
    await expect(
      verifyEmailWithOtp(user.email, "777888", {
        db: mongo.db,
        client: mongo.client,
        config,
        now: () => now,
      })
    ).rejects.toBeInstanceOf(AppError);

    expect(mongo.getTxCounts()).toEqual({ commitCount: 0, abortCount: 1 });
    expect(mongo.getOtps()).toHaveLength(1);
    expect(mongo.getUser(user._id.toHexString())?.isEmailVerified).toBe(false);
  });
});
