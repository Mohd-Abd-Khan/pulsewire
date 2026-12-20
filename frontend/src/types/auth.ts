import type { NewsCategory } from "./news";

export type AuthProviderType = "local" | "google";
export type ThemePreference = "light" | "dark" | "system";
export type SummaryLengthPreference = "short" | "medium" | "detailed";

export interface UserPreferences {
  preferredCategories: NewsCategory[];
  defaultCategory: NewsCategory;
  preferredTopics: string[];
  theme: ThemePreference;
  summaryLength: SummaryLengthPreference;
}

export interface PublicUser {
  id: string;
  email: string;
  name: string;
  avatarUrl: string | null;
  authProviders: AuthProviderType[];
  isEmailVerified: boolean;
  preferences: UserPreferences;
  createdAt: string;
  updatedAt: string;
}

export interface SignupPayload {
  name: string;
  email: string;
  password: string;
}

export interface SignupResponse {
  message: string;
  requiresVerification: boolean;
  email: string;
  otpExpiresInSeconds: number;
  resendCooldownSeconds: number;
}

export interface VerifyEmailPayload {
  email: string;
  otp: string;
}

export interface VerifyEmailResponse {
  message: string;
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
}

export interface ResendOtpPayload {
  email: string;
}

export interface ResendOtpResponse {
  message: string;
  otpExpiresInSeconds: number;
  resendCooldownSeconds: number;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export interface LoginResponse {
  accessToken: string;
  expiresIn: number;
  user: PublicUser;
}

export interface RefreshResponse {
  accessToken: string;
  expiresIn: number;
}

export interface LogoutResponse {
  message: string;
}

export interface MeResponse {
  user: PublicUser;
}

export interface UpdateProfilePayload {
  name?: string;
  avatarUrl?: string | null;
}

export interface UpdateProfileResponse {
  message: string;
  user: PublicUser;
}

export type UpdatePreferencesPayload = Partial<UserPreferences>;

export interface UpdatePreferencesResponse {
  message: string;
  preferences: UserPreferences;
}
