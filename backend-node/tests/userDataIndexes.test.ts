import type { Db } from "mongodb";
import {
  USER_DATA_INDEX_SPECS,
  ensureUserDataIndexes,
} from "../src/config/userDataIndexes";
import { AppError } from "../src/utils/AppError";

describe("User Data Index Bootstrap (Mocked MongoDB)", () => {
  function createMockDb(
    initialIndexes: Record<string, Array<Record<string, unknown>>> = {}
  ) {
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
            jest.fn(
              async (
                key: Record<string, unknown>,
                options: Record<string, unknown>
              ) => {
                const list = store.get(name) ?? [];
                list.push({ key, ...options });
                store.set(name, list);
                return String(options.name ?? "idx");
              }
            )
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

  it("creates all 4 legacy-compatible bookmark and history indexes when missing", async () => {
    const { db, store, createIndexSpies, dropIndexSpy } = createMockDb();

    const result = await ensureUserDataIndexes(db);

    expect(result.created).toEqual([
      "uniq_user_bookmark",
      "user_bookmarks_recent",
      "uniq_user_history",
      "user_history_recent",
    ]);
    expect(result.existing).toEqual([]);
    expect(dropIndexSpy).not.toHaveBeenCalled();

    expect(store.get("bookmarks")).toEqual([
      {
        key: { userId: 1, articleId: 1 },
        name: "uniq_user_bookmark",
        unique: true,
      },
      {
        key: { userId: 1, savedAt: -1 },
        name: "user_bookmarks_recent",
      },
    ]);

    expect(store.get("reading_history")).toEqual([
      {
        key: { userId: 1, articleId: 1 },
        name: "uniq_user_history",
        unique: true,
      },
      {
        key: { userId: 1, viewedAt: -1 },
        name: "user_history_recent",
      },
    ]);

    expect(createIndexSpies.get("bookmarks")).toHaveBeenCalledTimes(2);
    expect(createIndexSpies.get("reading_history")).toHaveBeenCalledTimes(2);
  });

  it("reuses existing matching indexes without dropping or recreating them and caches Db instances", async () => {
    const { db, createIndexSpies, dropIndexSpy } = createMockDb({
      bookmarks: [
        { key: { _id: 1 }, name: "_id_" },
        {
          key: { userId: 1, articleId: 1 },
          name: "uniq_user_bookmark",
          unique: true,
        },
        {
          key: { userId: 1, savedAt: -1 },
          name: "user_bookmarks_recent",
        },
      ],
      reading_history: [
        { key: { _id: 1 }, name: "_id_" },
        {
          key: { userId: 1, articleId: 1 },
          name: "legacy_equivalent_unique_history",
          unique: true,
        },
        {
          key: { userId: 1, viewedAt: -1 },
          name: "user_history_recent",
        },
      ],
    });

    const first = await ensureUserDataIndexes(db);
    expect(first.created).toEqual([]);
    expect(first.existing).toEqual(USER_DATA_INDEX_SPECS.map((s) => s.name));
    expect(createIndexSpies.get("bookmarks")).not.toHaveBeenCalled();
    expect(createIndexSpies.get("reading_history")).not.toHaveBeenCalled();
    expect(dropIndexSpy).not.toHaveBeenCalled();

    // Second invocation on same Db returns cached result without calling indexes() again
    const callsAfterFirst = (db.collection as jest.Mock).mock.calls.length;
    const second = await ensureUserDataIndexes(db);
    expect(second.created).toEqual([]);
    expect(second.existing).toEqual(USER_DATA_INDEX_SPECS.map((s) => s.name));
    expect((db.collection as jest.Mock).mock.calls.length).toBe(
      callsAfterFirst
    );
  });

  it("throws a 500 AppError if an existing named index conflicts with the required specification", async () => {
    const { db } = createMockDb({
      bookmarks: [
        {
          key: { userId: 1, articleId: 1 },
          name: "uniq_user_bookmark",
          unique: false, // conflicts with unique: true
        },
      ],
    });

    await expect(ensureUserDataIndexes(db)).rejects.toMatchObject({
      statusCode: 500,
    });
    await expect(ensureUserDataIndexes(db)).rejects.toBeInstanceOf(AppError);
  });

  it("skips gracefully when lightweight test Db mocks omit indexes()/createIndex()", async () => {
    const db = {
      collection: jest.fn(() => ({
        findOne: jest.fn(),
      })),
    } as unknown as Db;

    const result = await ensureUserDataIndexes(db);
    expect(result.created).toEqual([]);
    expect(result.existing).toEqual(USER_DATA_INDEX_SPECS.map((s) => s.name));
  });
});
