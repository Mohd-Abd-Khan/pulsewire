import { ClientSession, Db, ObjectId, UpdateFilter } from "mongodb";
import { getDatabase } from "../config/database";
import {
  AuthProvider,
  createDefaultPreferences,
  normalizeEmail,
  PublicUser,
  toPublicUser,
  UserDocument,
  UserPreferences,
  USERS_COLLECTION,
} from "../models/user.model";
import { AppError } from "../utils/AppError";

export interface RepositoryOptions {
  db?: Db;
  session?: ClientSession;
}

export interface CreateUserInput {
  email: string;
  name: string;
  avatarUrl?: string | null;
  passwordHash?: string | null;
  authProviders: AuthProvider[];
  googleId?: string | null;
  isEmailVerified: boolean;
  preferences?: Partial<UserPreferences>;
  lastLoginAt?: Date | null;
}

export interface UpdateUserInput {
  name?: string;
  avatarUrl?: string | null;
  passwordHash?: string | null;
  authProviders?: AuthProvider[];
  googleId?: string | null;
  isEmailVerified?: boolean;
  preferences?: UserPreferences;
  lastLoginAt?: Date | null;
}

async function resolveDb(options?: RepositoryOptions): Promise<Db> {
  return options?.db ?? getDatabase();
}

function parseObjectId(userId: string | ObjectId): ObjectId | null {
  if (userId instanceof ObjectId) {
    return userId;
  }
  if (typeof userId !== "string" || !ObjectId.isValid(userId)) {
    return null;
  }
  return new ObjectId(userId);
}

export async function findUserByEmail(
  email: string,
  options?: RepositoryOptions
): Promise<UserDocument | null> {
  if (typeof email !== "string" || email.trim().length === 0) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<UserDocument>(USERS_COLLECTION)
    .findOne(
      { email: normalizeEmail(email) },
      options?.session ? { session: options.session } : undefined
    );
}

export async function findUserByGoogleId(
  googleId: string,
  options?: RepositoryOptions
): Promise<UserDocument | null> {
  if (typeof googleId !== "string" || googleId.trim().length === 0) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<UserDocument>(USERS_COLLECTION)
    .findOne(
      { googleId: googleId.trim() },
      options?.session ? { session: options.session } : undefined
    );
}

export async function findUserById(
  userId: string | ObjectId,
  options?: RepositoryOptions
): Promise<UserDocument | null> {
  const objectId = parseObjectId(userId);
  if (!objectId) {
    return null;
  }
  const db = await resolveDb(options);
  return db
    .collection<UserDocument>(USERS_COLLECTION)
    .findOne(
      { _id: objectId },
      options?.session ? { session: options.session } : undefined
    );
}

export async function findPublicUserById(
  userId: string | ObjectId,
  options?: RepositoryOptions
): Promise<PublicUser | null> {
  const doc = await findUserById(userId, options);
  return doc ? toPublicUser(doc) : null;
}

export async function createUser(
  input: CreateUserInput,
  options?: RepositoryOptions
): Promise<UserDocument> {
  const db = await resolveDb(options);
  const now = new Date();
  const doc: UserDocument = {
    _id: new ObjectId(),
    email: normalizeEmail(input.email),
    name: input.name.trim(),
    avatarUrl: input.avatarUrl ?? null,
    passwordHash: input.passwordHash ?? null,
    authProviders: [...input.authProviders],
    googleId: input.googleId ?? null,
    isEmailVerified: input.isEmailVerified,
    preferences: createDefaultPreferences(input.preferences),
    lastLoginAt: input.lastLoginAt ?? null,
    createdAt: now,
    updatedAt: now,
  };

  try {
    await db
      .collection<UserDocument>(USERS_COLLECTION)
      .insertOne(
        doc,
        options?.session ? { session: options.session } : undefined
      );
    return doc;
  } catch (err) {
    const mongoCode = (err as { code?: number })?.code;
    if (mongoCode === 11000) {
      throw new AppError("An account with this email already exists.", 409);
    }
    throw err;
  }
}

export async function updateUserById(
  userId: string | ObjectId,
  update: UpdateUserInput,
  options?: RepositoryOptions
): Promise<UserDocument | null> {
  const objectId = parseObjectId(userId);
  if (!objectId) {
    return null;
  }

  const db = await resolveDb(options);
  const setFields: Partial<UserDocument> = {
    updatedAt: new Date(),
  };

  if (update.name !== undefined) {
    setFields.name = update.name.trim();
  }
  if (update.avatarUrl !== undefined) {
    setFields.avatarUrl = update.avatarUrl;
  }
  if (update.passwordHash !== undefined) {
    setFields.passwordHash = update.passwordHash;
  }
  if (update.authProviders !== undefined) {
    setFields.authProviders = [...update.authProviders];
  }
  if (update.googleId !== undefined) {
    setFields.googleId = update.googleId;
  }
  if (update.isEmailVerified !== undefined) {
    setFields.isEmailVerified = update.isEmailVerified;
  }
  if (update.preferences !== undefined) {
    setFields.preferences = update.preferences;
  }
  if (update.lastLoginAt !== undefined) {
    setFields.lastLoginAt = update.lastLoginAt;
  }

  const updateFilter: UpdateFilter<UserDocument> = {
    $set: setFields,
  };

  return db
    .collection<UserDocument>(USERS_COLLECTION)
    .findOneAndUpdate(
      { _id: objectId },
      updateFilter,
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}

export async function updateUserPreferencesById(
  userId: string | ObjectId,
  partialPreferences: Partial<UserPreferences>,
  options?: RepositoryOptions
): Promise<UserDocument | null> {
  const objectId = parseObjectId(userId);
  if (!objectId) {
    return null;
  }

  const db = await resolveDb(options);
  const setFields: Record<string, unknown> = {
    updatedAt: new Date(),
  };

  if (partialPreferences.preferredCategories !== undefined) {
    setFields["preferences.preferredCategories"] = [
      ...partialPreferences.preferredCategories,
    ];
  }
  if (partialPreferences.defaultCategory !== undefined) {
    setFields["preferences.defaultCategory"] = partialPreferences.defaultCategory;
  }
  if (partialPreferences.preferredTopics !== undefined) {
    setFields["preferences.preferredTopics"] = [
      ...partialPreferences.preferredTopics,
    ];
  }
  if (partialPreferences.theme !== undefined) {
    setFields["preferences.theme"] = partialPreferences.theme;
  }
  if (partialPreferences.summaryLength !== undefined) {
    setFields["preferences.summaryLength"] = partialPreferences.summaryLength;
  }

  return db
    .collection<UserDocument>(USERS_COLLECTION)
    .findOneAndUpdate(
      { _id: objectId },
      { $set: setFields } as unknown as UpdateFilter<UserDocument>,
      {
        returnDocument: "after",
        ...(options?.session ? { session: options.session } : {}),
      }
    );
}
