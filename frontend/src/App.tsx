import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  RefreshCw,
  RotateCcw,
  Sparkles,
  TrendingUp,
} from "lucide-react";
import { newsApi } from "./api/client";
import { AppSidebar } from "./components/AppSidebar";
import { ArticleCard } from "./components/ArticleCard";
import { ArticleSkeleton } from "./components/ArticleSkeleton";
import { LoginView } from "./components/auth/LoginView";
import { OAuthCallbackView } from "./components/auth/OAuthCallbackView";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { SignupView } from "./components/auth/SignupView";
import { VerifyEmailView } from "./components/auth/VerifyEmailView";
import { DiscoveryChat } from "./components/DiscoveryChat";
import { Footer } from "./components/Footer";
import { Header } from "./components/Header";
import { ProfilePreferencesView } from "./components/profile/ProfilePreferencesView";
import { ReadingModal } from "./components/ReadingModal";
import {
  RecommendationsView,
  clearRecommendationsCache,
} from "./components/RecommendationsView";
import { SavedView } from "./components/SavedView";
import { TrendingView } from "./components/TrendingView";
import { useAuth } from "./context/AuthContext";
import { useInfiniteScroll } from "./hooks/useInfiniteScroll";
import type {
  AppView,
  Article,
  DiscoverChatResponse,
  HealthResponse,
  HistoryEntry,
  NewsCategory,
  SavedBookmark,
  SummarizeResponse,
} from "./types/news";
import {
  applyThemePreference,
  readStoredThemeOverride,
  resolveEffectiveTheme,
  writeStoredThemeOverride,
} from "./utils/theme";

interface ToastState {
  type: "success" | "error";
  message: string;
}

const PAGE_LIMIT = 9;

function viewFromPathname(pathname: string): AppView {
  switch (pathname) {
    case "/trending":
      return "trending";
    case "/for-you":
      return "for-you";
    case "/login":
      return "login";
    case "/signup":
      return "signup";
    case "/verify-email":
      return "verify-email";
    case "/auth/callback":
      return "auth-callback";
    case "/profile":
      return "profile";
    case "/bookmarks":
      return "bookmarks";
    case "/history":
      return "history";
    default:
      return "discover";
  }
}

function pathnameForView(view: AppView): string {
  switch (view) {
    case "trending":
      return "/trending";
    case "for-you":
      return "/for-you";
    case "login":
      return "/login";
    case "signup":
      return "/signup";
    case "verify-email":
      return "/verify-email";
    case "auth-callback":
      return "/auth/callback";
    case "profile":
      return "/profile";
    case "bookmarks":
      return "/bookmarks";
    case "history":
      return "/history";
    case "discover":
    default:
      return "/";
  }
}

export function App() {
  const {
    user,
    status: authStatus,
    isAuthenticated,
    logout,
    setPendingVerificationEmail,
  } = useAuth();

  const [activeView, setActiveView] = useState<AppView>(() =>
    typeof window !== "undefined"
      ? viewFromPathname(window.location.pathname)
      : "discover"
  );
  const [postAuthView, setPostAuthView] = useState<AppView>("discover");
  const [loginReason, setLoginReason] = useState<string | null>(null);
  const [verifyCooldownSeconds, setVerifyCooldownSeconds] = useState(0);

  const [activeCategory, setActiveCategory] = useState<NewsCategory>("Tech");
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [desktopSidebarCollapsed, setDesktopSidebarCollapsed] = useState(false);
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false);
  const [themeOverride, setThemeOverride] = useState<"light" | "dark" | null>(
    () => readStoredThemeOverride()
  );
  const userSelectedCategoryRef = useRef(false);
  const previousUserIdRef = useRef<string | null>(null);

  // Main feed state (public)
  const [articles, setArticles] = useState<Article[]>([]);
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(true);
  const [feedLoading, setFeedLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [feedError, setFeedError] = useState<string | null>(null);

  // Discovery search state
  const [discoveryResult, setDiscoveryResult] =
    useState<DiscoverChatResponse | null>(null);
  const [discoveryLoading, setDiscoveryLoading] = useState(false);
  const [discoveryError, setDiscoveryError] = useState<string | null>(null);

  // Authenticated user-scoped persistence state
  const [bookmarks, setBookmarks] = useState<SavedBookmark[]>([]);
  const [bookmarksLoading, setBookmarksLoading] = useState(false);
  const [bookmarksError, setBookmarksError] = useState<string | null>(null);

  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyError, setHistoryError] = useState<string | null>(null);

  const [summaries, setSummaries] = useState<Record<string, SummarizeResponse>>(
    {}
  );
  const [selectedArticle, setSelectedArticle] = useState<Article | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);

  const showToast = useCallback((type: ToastState["type"], message: string) => {
    setToast({ type, message });
  }, []);

  const navigateTo = useCallback(
    (nextView: AppView, options?: { replace?: boolean }) => {
      setActiveView(nextView);
      if (typeof window !== "undefined") {
        const nextPath = pathnameForView(nextView);
        if (window.location.pathname !== nextPath) {
          if (options?.replace) {
            window.history.replaceState(null, "", nextPath);
          } else {
            window.history.pushState(null, "", nextPath);
          }
        }
      }
    },
    []
  );

  useEffect(() => {
    const handlePopState = () => {
      setActiveView(viewFromPathname(window.location.pathname));
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const effectiveTheme = useMemo(
    () =>
      resolveEffectiveTheme(
        themeOverride ?? user?.preferences?.theme ?? "light"
      ),
    [themeOverride, user?.preferences?.theme]
  );

  // When user saves a preference change in ProfilePreferencesView, clear manual override
  const previousUserThemeRef = useRef(user?.preferences?.theme);
  useEffect(() => {
    const nextPref = user?.preferences?.theme;
    if (previousUserThemeRef.current !== nextPref) {
      previousUserThemeRef.current = nextPref;
      if (nextPref !== undefined) {
        setThemeOverride(null);
      }
    }
  }, [user?.preferences?.theme]);

  // Apply effective theme preference cleanly & listen to OS theme changes in system mode
  useEffect(() => {
    const pref = themeOverride ?? user?.preferences?.theme ?? "light";
    applyThemePreference(pref);

    if (
      pref !== "system" ||
      typeof window === "undefined" ||
      typeof window.matchMedia !== "function"
    ) {
      return;
    }

    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const handleChange = () => applyThemePreference("system");
    if (typeof mediaQuery.addEventListener === "function") {
      mediaQuery.addEventListener("change", handleChange);
      return () => mediaQuery.removeEventListener("change", handleChange);
    }
    return undefined;
  }, [themeOverride, user?.preferences?.theme]);

  const handleToggleTheme = useCallback(() => {
    const nextMode: "light" | "dark" =
      effectiveTheme === "dark" ? "light" : "dark";
    setThemeOverride(nextMode);
    writeStoredThemeOverride(nextMode);
  }, [effectiveTheme]);

  const handleToggleSidebar = useCallback(() => {
    if (typeof window !== "undefined" && window.innerWidth < 1024) {
      setMobileSidebarOpen((prev) => !prev);
    } else {
      setDesktopSidebarCollapsed((prev) => !prev);
    }
  }, []);

  const bookmarkedIds = useMemo(
    () => new Set(bookmarks.map((b) => b.articleId)),
    [bookmarks]
  );

  const historyIds = useMemo(
    () => new Set(history.map((h) => h.articleId)),
    [history]
  );

  const loadHealth = useCallback(async () => {
    try {
      const data = await newsApi.getHealth();
      setHealth(data);
    } catch {
      // Health badge stays hidden if backend unreachable
    }
  }, []);

  const loadBookmarks = useCallback(async () => {
    if (!isAuthenticated) return;
    setBookmarksLoading(true);
    setBookmarksError(null);
    try {
      const data = await newsApi.getBookmarks();
      setBookmarks(data.bookmarks);
    } catch (err) {
      setBookmarksError(
        err instanceof Error ? err.message : "Failed to load bookmarks."
      );
    } finally {
      setBookmarksLoading(false);
    }
  }, [isAuthenticated]);

  const loadHistory = useCallback(async () => {
    if (!isAuthenticated) return;
    setHistoryLoading(true);
    setHistoryError(null);
    try {
      const data = await newsApi.getHistory();
      setHistory(data.history);
    } catch (err) {
      setHistoryError(
        err instanceof Error ? err.message : "Failed to load reading history."
      );
    } finally {
      setHistoryLoading(false);
    }
  }, [isAuthenticated]);

  const clearUserScopedCache = useCallback(
    (options?: { preserveSelectedArticle?: boolean }) => {
      setBookmarks([]);
      setBookmarksError(null);
      setBookmarksLoading(false);
      setHistory([]);
      setHistoryError(null);
      setHistoryLoading(false);
      setSummaries({});
      if (!options?.preserveSelectedArticle) {
        setSelectedArticle(null);
      }
      clearRecommendationsCache();
      userSelectedCategoryRef.current = false;
    },
    []
  );

  useEffect(() => {
    const currentUserId = user?.id ?? null;
    const previousUserId = previousUserIdRef.current;
    const userChanged = previousUserId !== currentUserId;
    if (userChanged) {
      clearUserScopedCache({
        preserveSelectedArticle: previousUserId === null && currentUserId !== null,
      });
      previousUserIdRef.current = currentUserId;
    }

    if (isAuthenticated && user) {
      if (
        userChanged &&
        !userSelectedCategoryRef.current &&
        user.preferences.defaultCategory
      ) {
        setActiveCategory(user.preferences.defaultCategory);
      }
      if (userChanged) {
        void loadBookmarks();
        void loadHistory();
      }
    }
  }, [
    user,
    isAuthenticated,
    clearUserScopedCache,
    loadBookmarks,
    loadHistory,
  ]);

  const loadNewsPage = useCallback(
    async (category: NewsCategory, targetPage: number, append: boolean) => {
      if (append) {
        setLoadingMore(true);
      } else {
        setFeedLoading(true);
        setFeedError(null);
      }

      try {
        const res = await newsApi.getNews(category, targetPage, PAGE_LIMIT);
        setArticles((prev) => {
          if (!append) return res.articles;
          const seen = new Set(prev.map((item) => item.id));
          const merged = [...prev];
          for (const art of res.articles) {
            if (!seen.has(art.id)) {
              seen.add(art.id);
              merged.push(art);
            }
          }
          return merged;
        });
        setPage(res.page);
        setHasMore(res.hasMore && res.articles.length > 0);
      } catch (err) {
        const msg =
          err instanceof Error ? err.message : "Failed to load news articles.";
        if (!append) {
          setFeedError(msg);
          setArticles([]);
        } else {
          showToast("error", msg);
          setHasMore(false);
        }
      } finally {
        setFeedLoading(false);
        setLoadingMore(false);
      }
    },
    [showToast]
  );

  useEffect(() => {
    void loadHealth();
  }, [loadHealth]);

  useEffect(() => {
    void loadNewsPage(activeCategory, 1, false);
  }, [activeCategory, loadNewsPage]);

  const handleSelectView = useCallback(
    (view: AppView) => {
      if (
        (view === "bookmarks" ||
          view === "history" ||
          view === "profile" ||
          view === "for-you") &&
        authStatus !== "initializing" &&
        !isAuthenticated
      ) {
        setPostAuthView(view);
        setLoginReason(
          `Sign in to access your ${
            view === "profile"
              ? "profile & preferences"
              : view === "for-you"
                ? "personalized For You feed"
                : view
          }.`
        );
        navigateTo("login");
        return;
      }
      setLoginReason(null);
      navigateTo(view);
    },
    [authStatus, isAuthenticated, navigateTo]
  );

  const handleSelectCategory = useCallback(
    (category: NewsCategory) => {
      userSelectedCategoryRef.current = true;
      setDiscoveryResult(null);
      setDiscoveryError(null);
      navigateTo("discover");
      if (category === activeCategory) {
        void loadNewsPage(category, 1, false);
      } else {
        setActiveCategory(category);
        setPage(1);
        setHasMore(true);
      }
    },
    [activeCategory, loadNewsPage, navigateTo]
  );

  const handleLoadMore = useCallback(() => {
    if (discoveryResult || feedLoading || loadingMore || !hasMore) return;
    void loadNewsPage(activeCategory, page + 1, true);
  }, [
    discoveryResult,
    feedLoading,
    loadingMore,
    hasMore,
    loadNewsPage,
    activeCategory,
    page,
  ]);

  const sentinelRef = useInfiniteScroll({
    hasMore: !discoveryResult && hasMore && !feedError,
    isLoading: feedLoading || loadingMore,
    onLoadMore: handleLoadMore,
  });

  const handleSummarize = useCallback(
    async (article: Article) => {
      if (!isAuthenticated) {
        setPostAuthView(
          activeView === "bookmarks" || activeView === "history"
            ? activeView
            : "discover"
        );
        setLoginReason("Sign in to generate Gemini AI article summaries.");
        showToast("error", "Sign in to use Gemini AI summaries.");
        navigateTo("login");
        return;
      }
      if (summaries[article.id]) return;
      const summary = await newsApi.summarizeArticle(
        article,
        user?.preferences?.summaryLength
      );
      setSummaries((prev) => ({ ...prev, [article.id]: summary }));
    },
    [
      activeView,
      isAuthenticated,
      navigateTo,
      showToast,
      summaries,
      user?.preferences?.summaryLength,
    ]
  );

  const handleToggleBookmark = useCallback(
    async (article: Article) => {
      if (!isAuthenticated) {
        setPostAuthView("discover");
        setLoginReason("Sign in to save bookmarks to your personal library.");
        showToast("error", "Sign in to save bookmarks.");
        navigateTo("login");
        return;
      }

      const currentlySaved = bookmarkedIds.has(article.id);
      try {
        if (currentlySaved) {
          await newsApi.removeBookmark(article.id);
          setBookmarks((prev) =>
            prev.filter((item) => item.articleId !== article.id)
          );
          clearRecommendationsCache();
          showToast("success", "Removed from bookmarks.");
        } else {
          const res = await newsApi.addBookmark(article);
          setBookmarks((prev) => {
            const filtered = prev.filter((item) => item.articleId !== article.id);
            return [res.bookmark, ...filtered];
          });
          clearRecommendationsCache();
          showToast(
            "success",
            res.alreadyExists ? "Already in bookmarks." : "Saved to bookmarks."
          );
        }
      } catch (err) {
        showToast(
          "error",
          err instanceof Error ? err.message : "Could not update bookmark."
        );
      }
    },
    [bookmarkedIds, isAuthenticated, navigateTo, showToast]
  );

  const handleAddToHistory = useCallback(
    async (article: Article, silent = false) => {
      if (!isAuthenticated) {
        if (!silent) {
          showToast("error", "Sign in to save articles to reading history.");
        }
        return;
      }

      try {
        const res = await newsApi.addToHistory(article);
        setHistory((prev) => {
          const filtered = prev.filter((item) => item.articleId !== article.id);
          return [res.entry, ...filtered];
        });
        if (!silent) {
          showToast("success", "Added to reading history.");
        }
      } catch (err) {
        if (!silent) {
          showToast(
            "error",
            err instanceof Error
              ? err.message
              : "Could not update reading history."
          );
        }
      }
    },
    [isAuthenticated, showToast]
  );

  const handleOpenArticle = useCallback(
    (article: Article) => {
      setSelectedArticle(article);
      if (isAuthenticated) {
        void handleAddToHistory(article, true);
      }
    },
    [handleAddToHistory, isAuthenticated]
  );

  const handleDiscover = async (query: string) => {
    if (!isAuthenticated) {
      setPostAuthView("discover");
      setLoginReason("Sign in to use Gemini RAG news discovery.");
      showToast("error", "Sign in to use Gemini RAG discovery.");
      navigateTo("login");
      return;
    }
    setDiscoveryLoading(true);
    setDiscoveryError(null);
    try {
      const result = await newsApi.discoverNews(query);
      setDiscoveryResult(result);
    } catch (err) {
      setDiscoveryError(
        err instanceof Error ? err.message : "Conversational search failed."
      );
    } finally {
      setDiscoveryLoading(false);
    }
  };

  const handleLogout = useCallback(async () => {
    await logout();
    clearUserScopedCache();
    setThemeOverride(null);
    writeStoredThemeOverride(null);
    setPostAuthView("discover");
    setLoginReason(null);
    navigateTo("discover", { replace: true });
    showToast("success", "Signed out successfully.");
  }, [clearUserScopedCache, logout, navigateTo, showToast]);

  const handleAuthSuccess = useCallback(
    (message: string) => {
      const target =
        postAuthView === "login" ||
        postAuthView === "signup" ||
        postAuthView === "verify-email" ||
        postAuthView === "auth-callback"
          ? "discover"
          : postAuthView;
      setPostAuthView("discover");
      setLoginReason(null);
      navigateTo(target, { replace: true });
      showToast("success", message);
    },
    [navigateTo, postAuthView, showToast]
  );

  const displayedFeedArticles = discoveryResult
    ? discoveryResult.articles
    : articles;
  const showLeadHero =
    !discoveryResult &&
    !feedLoading &&
    !discoveryLoading &&
    displayedFeedArticles.length > 0;
  const leadArticle = showLeadHero ? displayedFeedArticles[0] : null;
  const remainingArticles = showLeadHero
    ? displayedFeedArticles.slice(1)
    : displayedFeedArticles;
  const secondaryArticles =
    showLeadHero && remainingArticles.length >= 3
      ? remainingArticles.slice(0, 2)
      : [];
  const latestArticles =
    secondaryArticles.length > 0
      ? remainingArticles.slice(2)
      : remainingArticles;

  return (
    <div className="flex min-h-screen flex-col bg-[#F9FAFB] text-[#111827] transition-colors dark:bg-[#0B1120] dark:text-slate-100">
      <Header
        activeView={activeView}
        onSelectView={handleSelectView}
        onToggleSidebar={handleToggleSidebar}
        sidebarOpen={!desktopSidebarCollapsed || mobileSidebarOpen}
        effectiveTheme={effectiveTheme}
        onToggleTheme={handleToggleTheme}
        user={user}
        isAuthenticated={isAuthenticated}
        authStatus={authStatus}
        onLogout={handleLogout}
      />

      <div className="flex min-w-0 flex-1">
        <AppSidebar
          activeView={activeView}
          activeCategory={activeCategory}
          isDiscoveryActive={Boolean(discoveryResult)}
          preferredCategories={user?.preferences.preferredCategories}
          bookmarkCount={bookmarks.length}
          historyCount={history.length}
          isAuthenticated={isAuthenticated}
          health={health}
          desktopCollapsed={desktopSidebarCollapsed}
          mobileOpen={mobileSidebarOpen}
          onCloseMobile={() => setMobileSidebarOpen(false)}
          onSelectView={handleSelectView}
          onSelectCategory={handleSelectCategory}
        />

        <div className="flex min-w-0 flex-1 flex-col">
          {activeView === "login" && (
            <main className="flex-1">
              <LoginView
                redirectReason={loginReason}
                onSuccess={() => handleAuthSuccess("Welcome back to PulseWire.")}
                onNavigateSignup={() => {
                  setLoginReason(null);
                  navigateTo("signup");
                }}
                onNavigateVerifyEmail={(email) => {
                  setPendingVerificationEmail(email);
                  setVerifyCooldownSeconds(0);
                  navigateTo("verify-email");
                }}
              />
            </main>
          )}

          {activeView === "signup" && (
            <main className="flex-1">
              <SignupView
                onVerificationRequired={(email, cooldownSeconds) => {
                  setPendingVerificationEmail(email);
                  setVerifyCooldownSeconds(cooldownSeconds);
                  navigateTo("verify-email");
                }}
                onNavigateLogin={() => navigateTo("login")}
              />
            </main>
          )}

          {activeView === "verify-email" && (
            <main className="flex-1">
              <VerifyEmailView
                initialCooldownSeconds={verifyCooldownSeconds}
                onSuccess={() =>
                  handleAuthSuccess("Email verified. Welcome to PulseWire!")
                }
                onNavigateSignup={() => navigateTo("signup")}
                onNavigateLogin={() => navigateTo("login")}
              />
            </main>
          )}

          {activeView === "auth-callback" && (
            <main className="flex-1">
              <OAuthCallbackView
                onSuccess={() =>
                  handleAuthSuccess("Signed in with Google successfully.")
                }
                onNavigateLogin={() => navigateTo("login", { replace: true })}
                onNavigateDiscover={() => navigateTo("discover", { replace: true })}
              />
            </main>
          )}

          {activeView === "profile" && (
            <main className="flex-1">
              <ProtectedRoute
                onRequireAuth={() => {
                  setPostAuthView("profile");
                  setLoginReason("Sign in to manage your profile and preferences.");
                  navigateTo("login", { replace: true });
                }}
              >
                <ProfilePreferencesView
                  onLoggedOut={() => {
                    clearUserScopedCache();
                    setThemeOverride(null);
                    writeStoredThemeOverride(null);
                    navigateTo("discover", { replace: true });
                    showToast("success", "Signed out successfully.");
                  }}
                  onBackToDiscover={() => navigateTo("discover")}
                />
              </ProtectedRoute>
            </main>
          )}

          {activeView === "discover" && (
            <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
              {/* Compact Ask PulseWire Discovery */}
              <DiscoveryChat
                onDiscover={handleDiscover}
                onClear={() => {
                  setDiscoveryResult(null);
                  setDiscoveryError(null);
                }}
                isSearching={discoveryLoading}
                activeResult={discoveryResult}
                error={discoveryError}
              />

              {/* Section Masthead */}
              <div className="mt-6 mb-5 flex flex-wrap items-end justify-between gap-4 border-b border-[#E5E7EB] pb-4 dark:border-slate-800">
                <div>
                  <span className="text-[11px] font-semibold uppercase tracking-widest text-[#1E3A8A] dark:text-blue-400">
                    {discoveryResult
                      ? "Search Briefing"
                      : `${activeCategory} Desk`}
                  </span>
                  <h1 className="font-editorial mt-1 text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
                    {discoveryResult
                      ? `Discovery: "${discoveryResult.query}"`
                      : `${activeCategory} Headlines`}
                  </h1>
                  <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                    {discoveryResult
                      ? "Stories retrieved for your natural-language query."
                      : "Live multi-publisher reporting with instant summaries and cited Q&A."}
                  </p>
                </div>

                <div className="flex items-center gap-2">
                  {discoveryResult && (
                    <button
                      type="button"
                      onClick={() => {
                        setDiscoveryResult(null);
                        setDiscoveryError(null);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#1E3A8A]/25 bg-[#1E3A8A]/5 px-3 py-2 text-xs font-semibold text-[#1E3A8A] transition-colors hover:bg-[#1E3A8A]/10 dark:border-blue-500/40 dark:bg-blue-500/10 dark:text-blue-300"
                    >
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Back to {activeCategory} feed
                    </button>
                  )}

                  {!discoveryResult && !feedLoading && (
                    <button
                      type="button"
                      onClick={() => void loadNewsPage(activeCategory, 1, false)}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-[#111827] dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      Refresh
                    </button>
                  )}
                </div>
              </div>

              {feedError && !discoveryResult && (
                <div
                  role="alert"
                  className="rounded-xl border border-red-200 bg-red-50 p-5 text-[#111827] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
                >
                  <div className="flex items-start gap-3">
                    <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#DC2626] dark:text-red-400" />
                    <div>
                      <h3 className="text-sm font-semibold">
                        Unable to load {activeCategory} news
                      </h3>
                      <p className="mt-1 text-xs leading-relaxed text-[#6B7280] dark:text-red-300">
                        {feedError}
                      </p>
                      <button
                        type="button"
                        onClick={() => void loadNewsPage(activeCategory, 1, false)}
                        className="mt-3 rounded-lg bg-[#DC2626] px-4 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
                      >
                        Retry Feed
                      </button>
                    </div>
                  </div>
                </div>
              )}

              {(feedLoading || discoveryLoading) && (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                  {Array.from({ length: 6 }).map((_, idx) => (
                    <ArticleSkeleton key={idx} />
                  ))}
                </div>
              )}

              {!feedLoading &&
                !discoveryLoading &&
                !feedError &&
                displayedFeedArticles.length === 0 && (
                  <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white p-12 text-center dark:border-slate-800 dark:bg-[#111827]">
                    <p className="font-editorial text-lg font-bold text-[#111827] dark:text-white">
                      No matching articles found
                    </p>
                    <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
                      Try another topic or return to the main category headlines.
                    </p>
                  </div>
                )}

              {!feedLoading &&
                !discoveryLoading &&
                displayedFeedArticles.length > 0 && (
                  <>
                    {/* Lead Story */}
                    {leadArticle && (
                      <div className="mb-7">
                        <ArticleCard
                          key={leadArticle.id}
                          variant="featured"
                          article={leadArticle}
                          isBookmarked={
                            isAuthenticated && bookmarkedIds.has(leadArticle.id)
                          }
                          summary={summaries[leadArticle.id]}
                          onOpenArticle={handleOpenArticle}
                          onToggleBookmark={handleToggleBookmark}
                          onSummarize={handleSummarize}
                        />
                      </div>
                    )}

                    {/* Secondary Featured Stories */}
                    {secondaryArticles.length > 0 && (
                      <section aria-label="Featured coverage" className="mb-8">
                        <h2 className="mb-3.5 text-xs font-semibold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
                          Top Stories
                        </h2>
                        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                          {secondaryArticles.map((article) => (
                            <ArticleCard
                              key={article.id}
                              variant="secondary"
                              article={article}
                              isBookmarked={
                                isAuthenticated && bookmarkedIds.has(article.id)
                              }
                              summary={summaries[article.id]}
                              onOpenArticle={handleOpenArticle}
                              onToggleBookmark={handleToggleBookmark}
                              onSummarize={handleSummarize}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Latest News Grid */}
                    {latestArticles.length > 0 && (
                      <section aria-label="Latest reporting" className="space-y-3.5">
                        {leadArticle && (
                          <div className="flex items-center justify-between">
                            <h2 className="text-xs font-semibold uppercase tracking-wider text-[#6B7280] dark:text-slate-400">
                              Latest {activeCategory} Reporting
                            </h2>
                            <span className="tabular-nums text-xs text-[#6B7280] dark:text-slate-400">
                              {latestArticles.length}{" "}
                              {latestArticles.length === 1 ? "story" : "stories"}
                            </span>
                          </div>
                        )}
                        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                          {latestArticles.map((article) => (
                            <ArticleCard
                              key={article.id}
                              article={article}
                              isBookmarked={
                                isAuthenticated && bookmarkedIds.has(article.id)
                              }
                              summary={summaries[article.id]}
                              onOpenArticle={handleOpenArticle}
                              onToggleBookmark={handleToggleBookmark}
                              onSummarize={handleSummarize}
                            />
                          ))}
                        </div>
                      </section>
                    )}

                    {/* Editorial Intelligence Spotlights */}
                    {!discoveryResult && (
                      <section
                        aria-label="Intelligence workspaces"
                        className="mt-10 grid grid-cols-1 gap-5 rounded-xl border border-[#E5E7EB] bg-white p-5 md:grid-cols-2 sm:p-6 dark:border-slate-800 dark:bg-[#111827]"
                      >
                        <div className="flex flex-col justify-between rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-5 dark:border-slate-800 dark:bg-slate-900">
                          <div>
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#059669] dark:text-emerald-400">
                              <TrendingUp className="h-4 w-4" aria-hidden="true" />
                              Multi-Source Momentum
                            </span>
                            <h2 className="font-editorial mt-2 text-xl font-bold text-[#111827] dark:text-white">
                              Track Emerging Stories Across Publishers
                            </h2>
                            <p className="mt-1.5 text-xs leading-relaxed text-[#6B7280] dark:text-slate-300">
                              Inspect ranked story clusters across 24-hour and 7-day
                              windows with publisher diversity metrics.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectView("trending")}
                            className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-lg bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                          >
                            Explore Trending Radar
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>

                        <div className="flex flex-col justify-between rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-5 dark:border-slate-800 dark:bg-slate-900">
                          <div>
                            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1E3A8A] dark:text-blue-400">
                              <Sparkles className="h-4 w-4" aria-hidden="true" />
                              Tailored Reading Desk
                            </span>
                            <h2 className="font-editorial mt-2 text-xl font-bold text-[#111827] dark:text-white">
                              Personalized Briefing Ranked For You
                            </h2>
                            <p className="mt-1.5 text-xs leading-relaxed text-[#6B7280] dark:text-slate-300">
                              Blends your followed categories, topic preferences,
                              saved bookmarks, and reading history with transparent
                              reasons.
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleSelectView("for-you")}
                            className="mt-4 inline-flex w-fit items-center gap-1.5 rounded-lg border border-[#1E3A8A]/25 bg-white px-4 py-2 text-xs font-semibold text-[#1E3A8A] transition-colors hover:bg-[#1E3A8A]/5 dark:border-blue-500/40 dark:bg-slate-800 dark:text-blue-300 dark:hover:bg-slate-700"
                          >
                            Open Personalized Feed
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </div>
                      </section>
                    )}

                    {!discoveryResult && (
                      <div
                        ref={sentinelRef}
                        className="mt-8 flex flex-col items-center justify-center py-4"
                      >
                        {loadingMore ? (
                          <div className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-white px-4 py-2 text-xs font-semibold text-[#6B7280] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                            <Loader2 className="h-4 w-4 animate-spin text-[#1E3A8A] dark:text-blue-400" />
                            Loading more stories...
                          </div>
                        ) : hasMore ? (
                          <button
                            type="button"
                            onClick={handleLoadMore}
                            className="rounded-lg border border-[#E5E7EB] bg-white px-5 py-2.5 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                          >
                            Load more stories
                          </button>
                        ) : (
                          <p className="text-xs font-medium text-[#6B7280] dark:text-slate-400">
                            You&apos;ve reached the end of {activeCategory}{" "}
                            headlines.
                          </p>
                        )}
                      </div>
                    )}
                  </>
                )}
            </main>
          )}

          {activeView === "trending" && (
            <TrendingView
              isAuthenticated={isAuthenticated}
              bookmarkedIds={bookmarkedIds}
              summaries={summaries}
              onOpenArticle={handleOpenArticle}
              onToggleBookmark={handleToggleBookmark}
              onSummarize={handleSummarize}
            />
          )}

          {activeView === "for-you" && (
            <main className="flex-1">
              <ProtectedRoute
                onRequireAuth={() => {
                  setPostAuthView("for-you");
                  setLoginReason("Sign in to view personalized recommendations.");
                  navigateTo("login", { replace: true });
                }}
              >
                <RecommendationsView
                  userId={user?.id ?? ""}
                  isAuthenticated={isAuthenticated}
                  bookmarkedIds={bookmarkedIds}
                  summaries={summaries}
                  onOpenArticle={handleOpenArticle}
                  onToggleBookmark={handleToggleBookmark}
                  onSummarize={handleSummarize}
                  onRequireSignIn={() => {
                    setPostAuthView("for-you");
                    setLoginReason("Sign in to view personalized recommendations.");
                    navigateTo("login");
                  }}
                  onGoDiscover={() => navigateTo("discover")}
                />
              </ProtectedRoute>
            </main>
          )}

          {activeView === "bookmarks" && (
            <main className="flex-1">
              <ProtectedRoute
                onRequireAuth={() => {
                  setPostAuthView("bookmarks");
                  setLoginReason("Sign in to view your saved bookmarks.");
                  navigateTo("login", { replace: true });
                }}
              >
                <SavedView
                  mode="bookmarks"
                  items={bookmarks.map((b) => ({
                    article: b.article,
                    timestamp: b.savedAt,
                  }))}
                  isLoading={bookmarksLoading}
                  error={bookmarksError}
                  bookmarkedIds={bookmarkedIds}
                  summaries={summaries}
                  onRetry={() => void loadBookmarks()}
                  onOpenArticle={handleOpenArticle}
                  onToggleBookmark={handleToggleBookmark}
                  onSummarize={handleSummarize}
                  onGoDiscover={() => navigateTo("discover")}
                />
              </ProtectedRoute>
            </main>
          )}

          {activeView === "history" && (
            <main className="flex-1">
              <ProtectedRoute
                onRequireAuth={() => {
                  setPostAuthView("history");
                  setLoginReason("Sign in to view your reading history.");
                  navigateTo("login", { replace: true });
                }}
              >
                <SavedView
                  mode="history"
                  items={history.map((h) => ({
                    article: h.article,
                    timestamp: h.viewedAt,
                  }))}
                  isLoading={historyLoading}
                  error={historyError}
                  bookmarkedIds={bookmarkedIds}
                  summaries={summaries}
                  onRetry={() => void loadHistory()}
                  onOpenArticle={handleOpenArticle}
                  onToggleBookmark={handleToggleBookmark}
                  onSummarize={handleSummarize}
                  onGoDiscover={() => navigateTo("discover")}
                />
              </ProtectedRoute>
            </main>
          )}

          <Footer
            onSelectView={handleSelectView}
            onSelectCategory={handleSelectCategory}
          />
        </div>
      </div>

      <ReadingModal
        article={selectedArticle}
        isBookmarked={
          Boolean(selectedArticle && isAuthenticated) &&
          bookmarkedIds.has(selectedArticle!.id)
        }
        isInHistory={
          Boolean(selectedArticle && isAuthenticated) &&
          historyIds.has(selectedArticle!.id)
        }
        isAuthenticated={isAuthenticated}
        onClose={() => setSelectedArticle(null)}
        onToggleBookmark={handleToggleBookmark}
        onAddToHistory={(art) => void handleAddToHistory(art, false)}
        onSelectArticle={(art) => void handleOpenArticle(art)}
        onRequireSignIn={() => {
          setSelectedArticle(null);
          setPostAuthView("discover");
          setLoginReason("Sign in to ask grounded Gemini AI questions.");
          navigateTo("login");
        }}
      />

      {toast && (
        <div className="fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-lg border border-white/10 bg-[#111827] px-4 py-2.5 text-xs font-medium text-white shadow-lg">
          {toast.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 text-[#059669]" />
          ) : (
            <AlertCircle className="h-4 w-4 text-[#DC2626]" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
