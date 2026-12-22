import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AlertCircle, CheckCircle2, Loader2, RefreshCw } from "lucide-react";
import { newsApi } from "./api/client";
import { ArticleCard } from "./components/ArticleCard";
import { ArticleSkeleton } from "./components/ArticleSkeleton";
import { LoginView } from "./components/auth/LoginView";
import { OAuthCallbackView } from "./components/auth/OAuthCallbackView";
import { ProtectedRoute } from "./components/auth/ProtectedRoute";
import { SignupView } from "./components/auth/SignupView";
import { VerifyEmailView } from "./components/auth/VerifyEmailView";
import { CategoryBar } from "./components/CategoryBar";
import { DiscoveryChat } from "./components/DiscoveryChat";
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
import { applyThemePreference } from "./utils/theme";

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

  // Apply backend theme preference cleanly
  useEffect(() => {
    applyThemePreference(user?.preferences?.theme ?? "system");
  }, [user?.preferences?.theme]);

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

  const clearUserScopedCache = useCallback(() => {
    setBookmarks([]);
    setBookmarksError(null);
    setBookmarksLoading(false);
    setHistory([]);
    setHistoryError(null);
    setHistoryLoading(false);
    setSummaries({});
    setSelectedArticle(null);
    clearRecommendationsCache();
    userSelectedCategoryRef.current = false;
  }, []);

  // Synchronize user-scoped caches & preferences when account changes or logs out
  useEffect(() => {
    const currentUserId = user?.id ?? null;
    const userChanged = previousUserIdRef.current !== currentUserId;
    if (userChanged) {
      clearUserScopedCache();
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

  const handleSelectCategory = (category: NewsCategory) => {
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
  };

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
        setPostAuthView(activeView === "bookmarks" || activeView === "history" ? activeView : "discover");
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

  return (
    <div className="flex min-h-screen flex-col bg-stone-50 text-slate-900 transition-colors dark:bg-slate-950 dark:text-slate-100">
      <Header
        activeView={activeView}
        onSelectView={handleSelectView}
        bookmarkCount={bookmarks.length}
        historyCount={history.length}
        health={health}
        user={user}
        isAuthenticated={isAuthenticated}
        authStatus={authStatus}
        onLogout={handleLogout}
      />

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
                navigateTo("discover", { replace: true });
                showToast("success", "Signed out successfully.");
              }}
              onBackToDiscover={() => navigateTo("discover")}
            />
          </ProtectedRoute>
        </main>
      )}

      {activeView === "discover" && (
        <>
          <CategoryBar
            activeCategory={activeCategory}
            onSelectCategory={handleSelectCategory}
            isDiscoveryActive={Boolean(discoveryResult)}
            preferredCategories={user?.preferences.preferredCategories}
            onResetDiscovery={() => {
              setDiscoveryResult(null);
              setDiscoveryError(null);
            }}
          />

          <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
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

            <div className="mt-7 mb-5 flex items-baseline justify-between gap-4">
              <div>
                <h1 className="font-editorial text-2xl font-bold text-slate-900 sm:text-3xl dark:text-slate-100">
                  {discoveryResult
                    ? `Discovery: "${discoveryResult.query}"`
                    : `${activeCategory} Headlines`}
                </h1>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                  {discoveryResult
                    ? "Results retrieved via natural-language query interpretation."
                    : "Curated live reporting with instant 3-point summaries and AI-assisted reading."}
                </p>
              </div>
              {!discoveryResult && !feedLoading && (
                <button
                  type="button"
                  onClick={() => void loadNewsPage(activeCategory, 1, false)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Refresh
                </button>
              )}
            </div>

            {feedError && !discoveryResult && (
              <div className="rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200">
                <div className="flex items-start gap-3">
                  <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" />
                  <div>
                    <h3 className="text-sm font-semibold">
                      Unable to load {activeCategory} news
                    </h3>
                    <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                      {feedError}
                    </p>
                    <button
                      type="button"
                      onClick={() => void loadNewsPage(activeCategory, 1, false)}
                      className="mt-3 rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
                    >
                      Retry Feed
                    </button>
                  </div>
                </div>
              </div>
            )}

            {(feedLoading || discoveryLoading) && (
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                {Array.from({ length: 6 }).map((_, idx) => (
                  <ArticleSkeleton key={idx} />
                ))}
              </div>
            )}

            {!feedLoading &&
              !discoveryLoading &&
              !feedError &&
              displayedFeedArticles.length === 0 && (
                <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900">
                  <p className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    No matching articles found
                  </p>
                  <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    Try another topic or return to the main category headlines.
                  </p>
                </div>
              )}

            {!feedLoading &&
              !discoveryLoading &&
              displayedFeedArticles.length > 0 && (
                <>
                  <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
                    {displayedFeedArticles.map((article) => (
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

                  {!discoveryResult && (
                    <div
                      ref={sentinelRef}
                      className="mt-8 flex flex-col items-center justify-center py-6"
                    >
                      {loadingMore ? (
                        <div className="inline-flex items-center gap-2 rounded-full border border-stone-200 bg-white px-4 py-2 text-xs font-medium text-slate-600 shadow-2xs dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
                          <Loader2 className="h-4 w-4 animate-spin text-indigo-600" />
                          Loading more stories...
                        </div>
                      ) : hasMore ? (
                        <button
                          type="button"
                          onClick={handleLoadMore}
                          className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-stone-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                        >
                          Load more stories
                        </button>
                      ) : (
                        <p className="text-xs text-slate-400">
                          You&apos;ve reached the end of {activeCategory}{" "}
                          headlines.
                        </p>
                      )}
                    </div>
                  )}
                </>
              )}
          </main>
        </>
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
        <div className="fixed right-4 bottom-4 z-50 flex items-center gap-2 rounded-xl border border-stone-200 bg-slate-900 px-4 py-2.5 text-xs font-medium text-white shadow-lg dark:border-slate-700">
          {toast.type === "success" ? (
            <CheckCircle2 className="h-4 w-4 text-emerald-400" />
          ) : (
            <AlertCircle className="h-4 w-4 text-rose-400" />
          )}
          <span>{toast.message}</span>
        </div>
      )}
    </div>
  );
}

export default App;
