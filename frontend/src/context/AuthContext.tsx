import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import {
  ApiError,
  authApi,
  clearAccessToken,
  getAccessToken,
  setAccessToken,
  setSessionInvalidatedHandler,
  usersApi,
} from "../api/client";
import type {
  PublicUser,
  ResendOtpResponse,
  SignupResponse,
  UpdatePreferencesPayload,
  UpdateProfilePayload,
  UserPreferences,
} from "../types/auth";

export type AuthStatus = "initializing" | "authenticated" | "unauthenticated";

export interface AuthContextValue {
  user: PublicUser | null;
  status: AuthStatus;
  isAuthenticated: boolean;
  pendingVerificationEmail: string | null;
  setPendingVerificationEmail: (email: string | null) => void;
  restoreSession: () => Promise<boolean>;
  signup: (
    name: string,
    email: string,
    password: string
  ) => Promise<SignupResponse>;
  verifyEmail: (email: string, otp: string) => Promise<PublicUser>;
  resendOtp: (email: string) => Promise<ResendOtpResponse>;
  login: (email: string, password: string) => Promise<PublicUser>;
  startGoogleSignIn: (redirectTo?: string) => void;
  logout: () => Promise<void>;
  refreshProfile: () => Promise<PublicUser>;
  updateProfile: (payload: UpdateProfilePayload) => Promise<PublicUser>;
  updatePreferences: (
    payload: UpdatePreferencesPayload
  ) => Promise<UserPreferences>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

interface AuthProviderProps {
  children: React.ReactNode;
  onNavigateExternal?: (url: string) => void;
  skipInitialRestore?: boolean;
}

export function AuthProvider({
  children,
  onNavigateExternal,
  skipInitialRestore = false,
}: AuthProviderProps) {
  const [user, setUser] = useState<PublicUser | null>(null);
  const [status, setStatus] = useState<AuthStatus>(
    skipInitialRestore ? "unauthenticated" : "initializing"
  );
  const [pendingVerificationEmail, setPendingVerificationEmail] = useState<
    string | null
  >(null);

  const initStartedRef = useRef(false);

  const clearLocalSession = useCallback(() => {
    clearAccessToken();
    setUser(null);
    setStatus("unauthenticated");
    setPendingVerificationEmail(null);
  }, []);

  useEffect(() => {
    setSessionInvalidatedHandler(clearLocalSession);
    return () => {
      setSessionInvalidatedHandler(null);
    };
  }, [clearLocalSession]);

  const restoreSession = useCallback(async (): Promise<boolean> => {
    try {
      const token = getAccessToken() ?? (await authApi.refresh());
      if (!token) {
        clearLocalSession();
        return false;
      }

      const { user: fetchedUser } = await authApi.getMe();
      setUser(fetchedUser);
      setStatus("authenticated");
      setPendingVerificationEmail(null);
      return true;
    } catch (err) {
      if (err instanceof ApiError && (err.status === 401 || err.status === 404)) {
        clearLocalSession();
        return false;
      }
      // Transient backend outage during cold startup falls back to public state cleanly.
      clearLocalSession();
      return false;
    }
  }, [clearLocalSession]);

  useEffect(() => {
    if (skipInitialRestore || initStartedRef.current) {
      return;
    }
    initStartedRef.current = true;
    void restoreSession();
  }, [restoreSession, skipInitialRestore]);

  const signup = useCallback(
    async (
      name: string,
      email: string,
      password: string
    ): Promise<SignupResponse> => {
      const response = await authApi.signup({ name, email, password });
      setPendingVerificationEmail(response.email);
      return response;
    },
    []
  );

  const verifyEmail = useCallback(
    async (email: string, otp: string): Promise<PublicUser> => {
      const response = await authApi.verifyEmail({ email, otp });
      setAccessToken(response.accessToken);
      setUser(response.user);
      setStatus("authenticated");
      setPendingVerificationEmail(null);
      return response.user;
    },
    []
  );

  const resendOtp = useCallback(
    async (email: string): Promise<ResendOtpResponse> => {
      return authApi.resendOtp({ email });
    },
    []
  );

  const login = useCallback(
    async (email: string, password: string): Promise<PublicUser> => {
      const response = await authApi.login({ email, password });
      setAccessToken(response.accessToken);
      setUser(response.user);
      setStatus("authenticated");
      setPendingVerificationEmail(null);
      return response.user;
    },
    []
  );

  const startGoogleSignIn = useCallback(
    (redirectTo?: string) => {
      const url = authApi.getGoogleStartUrl(redirectTo);
      if (onNavigateExternal) {
        onNavigateExternal(url);
        return;
      }
      window.location.assign(url);
    },
    [onNavigateExternal]
  );

  const logout = useCallback(async (): Promise<void> => {
    try {
      await authApi.logout();
    } catch {
      // Clear client authentication state even if backend logout fails transiently.
    } finally {
      clearLocalSession();
    }
  }, [clearLocalSession]);

  const refreshProfile = useCallback(async (): Promise<PublicUser> => {
    const { user: freshUser } = await authApi.getMe();
    setUser(freshUser);
    setStatus("authenticated");
    return freshUser;
  }, []);

  const updateProfile = useCallback(
    async (payload: UpdateProfilePayload): Promise<PublicUser> => {
      const { user: updatedUser } = await usersApi.updateProfile(payload);
      setUser(updatedUser);
      return updatedUser;
    },
    []
  );

  const updatePreferences = useCallback(
    async (payload: UpdatePreferencesPayload): Promise<UserPreferences> => {
      const { preferences } = await usersApi.updatePreferences(payload);
      setUser((prev) =>
        prev
          ? {
              ...prev,
              preferences,
            }
          : prev
      );
      return preferences;
    },
    []
  );

  const value: AuthContextValue = {
    user,
    status,
    isAuthenticated: status === "authenticated" && user !== null,
    pendingVerificationEmail,
    setPendingVerificationEmail,
    restoreSession,
    signup,
    verifyEmail,
    resendOtp,
    login,
    startGoogleSignIn,
    logout,
    refreshProfile,
    updateProfile,
    updatePreferences,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error("useAuth must be used within an AuthProvider.");
  }
  return ctx;
}
