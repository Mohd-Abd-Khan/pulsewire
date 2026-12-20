import type { Db } from "mongodb";
import { AUTH_INDEX_SPECS, ensureAuthIndexes } from "../src/config/authIndexes";
import { AppError } from "../src/utils/AppError";

describe("Auth Index Bootstrap (Mocked MongoDB)", () => {
  function createMockDb(initialIndexes: Record<string, Array<Record<string, unknown>>> = {}) {
    const store = new Map<string, Array<Record<string, unknown>>>();
    for (const [col, list] of Object.entries(initialIndexes)) {
      store.set(col, [...list]);
    }

    const createIndexSpies = new Map<string, jest.Mock>();
    const dropIndexSpy = jest.fn();

    const db = {
      collection: jest.fn((name: string) => {
        if (!createIndexSpies.has(name)) {
          createIndexSpies.set(
            name,
            jest.fn(async (key: Record<string, unknown>, options: Record<string, unknown>) => {
              const list = store.get(name) ?? [];
              list.push({ key, ...options });
              store.set(name, list);
              return String(options.name ?? "idx");
            })
          );
        }

        return {
          indexes: jest.fn(async () => {
            if (!store.has(name)) {
              const err = new Error("ns does not exist") as Error & {
                code?: number;
                codeName?: string;
              };
              err.code = 26;
              err.codeName = "NamespaceNotFound";
              throw err;
            }
            return store.get(name) ?? [];
          }),
          createIndex: createIndexSpies.get(name)!,
          dropIndex: dropIndexSpy,
        };
      }),
    } as unknown as Db;

    return { db, store, createIndexSpies, dropIndexSpy };
  }

  it("creates all 8 required auth indexes with exact names, partial filter, and TTLs without touching bookmarks or reading_history", async () => {
    const { db, store, createIndexSpies } = createMockDb();

    const result = await ensureAuthIndexes(db);

    expect(result.created).toHaveLength(8);
    expect(result.existing).toHaveLength(0);
    expect(result.created).toEqual([
      "users.uniq_user_email",
      "users.uniq_user_google_id",
      "refresh_tokens.uniq_refresh_token_hash",
      "refresh_tokens.idx_refresh_user_family",
      "refresh_tokens.ttl_refresh_expires_at",
      "email_verification_otps.uniq_active_otp_user_purpose",
      "email_verification_otps.idx_otp_email",
      "email_verification_otps.ttl_otp_expires_at",
    ]);

    // Never touches legacy/existing collections
    expect((db.collection as jest.Mock).mock.calls.map((c) => c[0])).not.toContain(
      "bookmarks"
    );
    expect((db.collection as jest.Mock).mock.calls.map((c) => c[0])).not.toContain(
      "reading_history"
    );

    // Partial unique index for Google ID
    const usersIndexes = store.get("users") ?? [];
    expect(usersIndexes).toContainEqual({
      key: { googleId: 1 },
      name: "uniq_user_google_id",
      unique: true,
      partialFilterExpression: { googleId: { $type: "string" } },
    });

    // TTL indexes with expireAfterSeconds: 0
    const refreshIndexes = store.get("refresh_tokens") ?? [];
    expect(refreshIndexes).toContainEqual({
      key: { expiresAt: 1 },
      name: "ttl_refresh_expires_at",
      expireAfterSeconds: 0,
    });

    const otpIndexes = store.get("email_verification_otps") ?? [];
    expect(otpIndexes).toContainEqual({
      key: { expiresAt: 1 },
      name: "ttl_otp_expires_at",
      expireAfterSeconds: 0,
    });

    expect(createIndexSpies.get("users")).toHaveBeenCalledTimes(2);
    expect(createIndexSpies.get("refresh_tokens")).toHaveBeenCalledTimes(3);
    expect(createIndexSpies.get("email_verification_otps")).toHaveBeenCalledTimes(3);
  });

  it("is idempotent when run repeatedly and does not drop or recreate existing matching indexes", async () => {
    const { db, createIndexSpies, dropIndexSpy } = createMockDb();

    const first = await ensureAuthIndexes(db);
    expect(first.created).toHaveLength(AUTH_INDEX_SPECS.length);

    const second = await ensureAuthIndexes(db);
    expect(second.created).toHaveLength(0);
    expect(second.existing).toHaveLength(AUTH_INDEX_SPECS.length);
    expect(dropIndexSpy).not.toHaveBeenCalled();

    // createIndex call counts did not increase on second run
    expect(createIndexSpies.get("users")).toHaveBeenCalledTimes(2);
    expect(createIndexSpies.get("refresh_tokens")).toHaveBeenCalledTimes(3);
    expect(createIndexSpies.get("email_verification_otps")).toHaveBeenCalledTimes(3);
  });

  it("throws clear error without dropping index when an existing index definition conflicts", async () => {
    const { db, dropIndexSpy } = createMockDb({
      users: [
        {
          name: "uniq_user_email",
          key: { email: 1 },
          unique: false, // conflict: expected unique: true
        },
      ],
    });

    await expect(ensureAuthIndexes(db)).rejects.toThrow(
      /Index conflict on "users\.uniq_user_email"/
    );
    expect(dropIndexSpy).not.toHaveBeenCalled();
  });

  it("maps duplicate key 11000 during unique index creation to a clear AppError", async () => {
    const { db } = createMockDb({ users: [] });
    const mockUsersCol = {
      indexes: jest.fn(async () => []),
      createIndex: jest.fn(async () => {
        const err = new Error("E11000 duplicate key") as Error & { code?: number };
        err.code = 11000;
        throw err;
      }),
    };
    (db.collection as jest.Mock).mockImplementationOnce(() => mockUsersCol);

    await expect(ensureAuthIndexes(db)).rejects.toBeInstanceOf(AppError);
  });
});
