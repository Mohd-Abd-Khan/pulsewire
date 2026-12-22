import type {
  LoginPayload,
  LoginResponse,
  LogoutResponse,
  MeResponse,
  ResendOtpPayload,
  ResendOtpResponse,
  SignupPayload,
  SignupResponse,
  UpdatePreferencesPayload,
  UpdatePreferencesResponse,
  UpdateProfilePayload,
  UpdateProfileResponse,
  VerifyEmailPayload,
  VerifyEmailResponse,
} from "../types/auth";
import type {
  AiHealthResponse,
  Article,
  ArticleChatResponse,
  DiscoverChatResponse,
  HealthResponse,
  HistoryEntry,
  NewsCategory,
  PaginatedNewsResponse,
  PersonalizedRecommendationsResponse,
  RelatedNewsResponse,
  SavedBookmark,
  SummaryLength,
  SummarizeResponse,
  TrendingCategoryFilter,
  TrendingTopicsResponse,
  TrendingWindow,
} from "../types/news";

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/$/, "");

export class ApiError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

// Strict in-memory access token store (never localStorage or sessionStorage).
let inMemoryAccessToken: string | null = null;
let refreshInFlightPromise: Promise<string | null> | null = null;
let sessionInvalidatedHandler: (() => void) | null = null;

export function getAccessToken(): string | null {
  return inMemoryAccessToken;
}

export function setAccessToken(token: string | null): void {
  inMemoryAccessToken = token && token.trim().length > 0 ? token : null;
}

export function clearAccessToken(): void {
  inMemoryAccessToken = null;
}

export function setSessionInvalidatedHandler(
  handler: (() => void) | null
): void {
  sessionInvalidatedHandler = handler;
}

export function resetClientAuthStateForTests(): void {
  inMemoryAccessToken = null;
  refreshInFlightPromise = null;
  sessionInvalidatedHandler = null;
}

function buildErrorDetail(
  data: Record<string, unknown> | null,
  status: number
): string {
  if (data && typeof data.detail === "string" && data.detail.trim()) {
    return data.detail;
  }
  if (data && typeof data.message === "string" && data.message.trim()) {
    return data.message;
  }
  return `Request failed with status ${status}.`;
}

async function parseJsonSafe(
  response: Response
): Promise<Record<string, unknown> | null> {
  try {
    return (await response.json()) as Record<string, unknown>;
  } catch {
    return null;
  }
}

/**
 * Single-flight refresh call using the HttpOnly refresh cookie.
 * Prevents concurrent duplicate /api/auth/refresh requests that would trigger
 * refresh-token reuse detection.
 */
export async function refreshAccessTokenSingleFlight(): Promise<string | null> {
  if (refreshInFlightPromise) {
    return refreshInFlightPromise;
  }

  refreshInFlightPromise = (async () => {
    let response: Response;
    try {
      response = await fetch(`${API_BASE}/api/auth/refresh`, {
        method: "POST",
        credentials: "include",
        headers: {
          "Content-Type": "application/json",
        },
      });
    } catch {
      throw new ApiError(
        "Unable to reach the backend server. Please verify the API is running.",
        0
      );
    }

    const data = await parseJsonSafe(response);
    if (!response.ok) {
      if (response.status === 401) {
        clearAccessToken();
        sessionInvalidatedHandler?.();
        return null;
      }
      throw new ApiError(buildErrorDetail(data, response.status), response.status);
    }

    const token =
      data && typeof data.accessToken === "string" ? data.accessToken : null;
    if (!token) {
      clearAccessToken();
      sessionInvalidatedHandler?.();
      return null;
    }

    setAccessToken(token);
    return token;
  })().finally(() => {
    refreshInFlightPromise = null;
  });

  return refreshInFlightPromise;
}

interface RequestOptions extends RequestInit {
  requiresAuth?: boolean;
  skipAuthRefresh?: boolean;
  includeCredentials?: boolean;
}

async function executeFetch(
  path: string,
  options: RequestOptions,
  bearerToken: string | null
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    ...((options.headers as Record<string, string> | undefined) ?? {}),
  };

  if (bearerToken && !headers.Authorization) {
    headers.Authorization = `Bearer ${bearerToken}`;
  }

  try {
    return await fetch(`${API_BASE}${path}`, {
      ...options,
      headers,
      credentials: options.includeCredentials
        ? "include"
        : (options.credentials ?? "same-origin"),
    });
  } catch (err) {
    if (
      options.signal?.aborted ||
      (err instanceof Error && err.name === "AbortError")
    ) {
      throw err;
    }
    throw new ApiError(
      "Unable to reach the backend server. Please verify the API is running.",
      0
    );
  }
}

async function request<T>(
  path: string,
  options: RequestOptions = {}
): Promise<T> {
  const initialToken =
    options.requiresAuth || !options.skipAuthRefresh ? inMemoryAccessToken : null;

  let response = await executeFetch(path, options, initialToken);

  const canRetryWithRefresh =
    response.status === 401 &&
    !options.skipAuthRefresh &&
    (options.requiresAuth === true || initialToken !== null);

  if (canRetryWithRefresh) {
    const refreshedToken = await refreshAccessTokenSingleFlight();
    if (refreshedToken) {
      // Retry strictly once with the newly rotated access token.
      response = await executeFetch(path, options, refreshedToken);
      if (response.status === 401) {
        clearAccessToken();
        sessionInvalidatedHandler?.();
      }
    }
  }

  const data = await parseJsonSafe(response);
  if (!response.ok) {
    throw new ApiError(buildErrorDetail(data, response.status), response.status);
  }

  return data as T;
}

export const authApi = {
  signup: (payload: SignupPayload) =>
    request<SignupResponse>("/api/auth/signup", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
      includeCredentials: true,
    }),

  verifyEmail: async (payload: VerifyEmailPayload) => {
    const res = await request<VerifyEmailResponse>("/api/auth/verify-email", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
      includeCredentials: true,
    });
    setAccessToken(res.accessToken);
    return res;
  },

  resendOtp: (payload: ResendOtpPayload) =>
    request<ResendOtpResponse>("/api/auth/resend-otp", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
      includeCredentials: true,
    }),

  login: async (payload: LoginPayload) => {
    const res = await request<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify(payload),
      skipAuthRefresh: true,
      includeCredentials: true,
    });
    setAccessToken(res.accessToken);
    return res;
  },

  refresh: () => refreshAccessTokenSingleFlight(),

  logout: () =>
    request<LogoutResponse>("/api/auth/logout", {
      method: "POST",
      skipAuthRefresh: true,
      includeCredentials: true,
    }),

  getMe: () =>
    request<MeResponse>("/api/auth/me", {
      method: "GET",
      requiresAuth: true,
      includeCredentials: true,
    }),

  getGoogleStartUrl: (redirectTo?: string) => {
    const base = `${API_BASE}/api/auth/google`;
    if (redirectTo && redirectTo.startsWith("/") && !redirectTo.startsWith("//")) {
      return `${base}?redirectTo=${encodeURIComponent(redirectTo)}`;
    }
    return base;
  },
};

export const usersApi = {
  updateProfile: (payload: UpdateProfilePayload) =>
    request<UpdateProfileResponse>("/api/users/me", {
      method: "PATCH",
      body: JSON.stringify(payload),
      requiresAuth: true,
      includeCredentials: true,
    }),

  updatePreferences: (payload: UpdatePreferencesPayload) =>
    request<UpdatePreferencesResponse>("/api/users/me/preferences", {
      method: "PATCH",
      body: JSON.stringify(payload),
      requiresAuth: true,
      includeCredentials: true,
    }),
};

export function isValidArticleId(articleId: string | null | undefined): boolean {
  if (typeof articleId !== "string") {
    return false;
  }
  const trimmed = articleId.trim();
  return (
    trimmed.length >= 1 &&
    trimmed.length <= 256 &&
    !/[\s\x00-\x1f\x7f]/.test(trimmed)
  );
}

export const newsApi = {
  getHealth: () =>
    request<HealthResponse>("/api/health", { skipAuthRefresh: true }),

  getNews: (category: NewsCategory, page = 1, limit = 9) =>
    request<PaginatedNewsResponse>(
      `/api/news?category=${encodeURIComponent(category)}&page=${page}&limit=${limit}`,
      { skipAuthRefresh: true }
    ),

  getRelatedNews: (articleId: string, limit = 5, signal?: AbortSignal) => {
    if (!isValidArticleId(articleId)) {
      return Promise.reject(new ApiError("Invalid article identifier.", 400));
    }
    const normalizedId = articleId.trim();
    const numericLimit = Number.isFinite(limit) ? Math.trunc(limit) : 5;
    const boundedLimit = Math.min(12, Math.max(1, numericLimit));
    return request<RelatedNewsResponse>(
      `/api/news/${encodeURIComponent(normalizedId)}/related?limit=${boundedLimit}`,
      { skipAuthRefresh: true, signal }
    );
  },

  getTrendingTopics: async (params?: {
    window?: TrendingWindow;
    category?: TrendingCategoryFilter;
    limit?: number;
    signal?: AbortSignal;
  }): Promise<TrendingTopicsResponse> => {
    const safeWindow: TrendingWindow = params?.window === "7d" ? "7d" : "24h";
    const allowedCategories: readonly TrendingCategoryFilter[] = [
      "all",
      "Tech",
      "Finance",
      "Global",
      "Sports",
    ];
    const safeCategory: TrendingCategoryFilter =
      params?.category && allowedCategories.includes(params.category)
        ? params.category
        : "all";
    const rawLimit = params?.limit ?? 8;
    const numericLimit = Number.isFinite(rawLimit) ? Math.trunc(rawLimit) : 8;
    const boundedLimit = Math.min(20, Math.max(1, numericLimit));

    const data = await request<TrendingTopicsResponse>(
      `/api/news/trending?window=${encodeURIComponent(safeWindow)}&category=${encodeURIComponent(safeCategory)}&limit=${boundedLimit}`,
      { skipAuthRefresh: true, signal: params?.signal }
    );

    if (!data || typeof data !== "object" || !Array.isArray(data.topics)) {
      throw new ApiError(
        "Received an unexpected Trending Topics response format.",
        502
      );
    }

    return data;
  },

  getRecommendations: async (
    limit = 10,
    signal?: AbortSignal
  ): Promise<PersonalizedRecommendationsResponse> => {
    const rawLimit = Number.isFinite(limit) ? Math.trunc(limit) : 10;
    const boundedLimit = Math.min(20, Math.max(1, rawLimit));

    const data = await request<PersonalizedRecommendationsResponse>(
      `/api/news/recommendations?limit=${boundedLimit}`,
      {
        requiresAuth: true,
        includeCredentials: true,
        signal,
      }
    );

    if (
      !data ||
      typeof data !== "object" ||
      !Array.isArray(data.recommendations)
    ) {
      throw new ApiError(
        "Received an unexpected Recommendations response format.",
        502
      );
    }

    return data;
  },

  summarizeArticle: (article: Article, summaryLength?: SummaryLength) =>
    request<SummarizeResponse>("/api/ai/summarize", {
      method: "POST",
      body: JSON.stringify({
        articleId: article.id,
        ...(summaryLength ? { summaryLength } : {}),
      }),
      requiresAuth: true,
      includeCredentials: true,
    }),

  getBookmarks: () =>
    request<{ bookmarks: SavedBookmark[]; count: number; userId?: string }>(
      "/api/bookmarks",
      { requiresAuth: true, includeCredentials: true }
    ),

  addBookmark: (article: Article) =>
    request<{ message: string; alreadyExists: boolean; bookmark: SavedBookmark }>(
      "/api/bookmarks",
      {
        method: "POST",
        body: JSON.stringify({ articleId: article.id, article }),
        requiresAuth: true,
        includeCredentials: true,
      }
    ),

  removeBookmark: (articleId: string) =>
    request<{ message: string; articleId: string }>(
      `/api/bookmarks/${encodeURIComponent(articleId)}`,
      {
        method: "DELETE",
        requiresAuth: true,
        includeCredentials: true,
      }
    ),

  getHistory: () =>
    request<{ history: HistoryEntry[]; count: number; userId?: string }>(
      "/api/history",
      { requiresAuth: true, includeCredentials: true }
    ),

  addToHistory: (article: Article) =>
    request<{ message: string; entry: HistoryEntry }>("/api/history", {
      method: "POST",
      body: JSON.stringify({ articleId: article.id, article }),
      requiresAuth: true,
      includeCredentials: true,
    }),

  askArticle: (article: Article, question: string) =>
    request<ArticleChatResponse>("/api/ai/ask-article", {
      method: "POST",
      body: JSON.stringify({
        articleId: article.id,
        question,
      }),
      requiresAuth: true,
      includeCredentials: true,
    }),

  discoverNews: (
    query: string,
    page = 1,
    limit = 8,
    category?: NewsCategory
  ) =>
    request<DiscoverChatResponse>("/api/ai/discover", {
      method: "POST",
      body: JSON.stringify({
        query,
        page,
        limit,
        ...(category ? { category } : {}),
      }),
      requiresAuth: true,
      includeCredentials: true,
    }),

  getAiHealth: () =>
    request<AiHealthResponse>("/api/ai/health", {
      method: "GET",
      requiresAuth: true,
      includeCredentials: true,
    }),
};
