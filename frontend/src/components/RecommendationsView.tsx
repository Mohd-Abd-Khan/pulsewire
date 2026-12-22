import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Compass,
  Info,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import { ApiError, newsApi } from "../api/client";
import type {
  Article,
  PersonalizedRecommendationsResponse,
  RecommendedArticleItem,
  SummarizeResponse,
} from "../types/news";
import { ArticleCard } from "./ArticleCard";
import { ArticleSkeleton } from "./ArticleSkeleton";

const LIMIT_OPTIONS = [5, 10, 15, 20] as const;
const MAX_CACHE_ENTRIES = 8;

const recommendationsCache = new Map<
  string,
  PersonalizedRecommendationsResponse
>();

export function clearRecommendationsCache(): void {
  recommendationsCache.clear();
}

function writeRecommendationsCache(
  key: string,
  value: PersonalizedRecommendationsResponse
): void {
  if (recommendationsCache.has(key)) {
    recommendationsCache.delete(key);
  }
  recommendationsCache.set(key, value);
  if (recommendationsCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = recommendationsCache.keys().next().value;
    if (oldestKey !== undefined) {
      recommendationsCache.delete(oldestKey);
    }
  }
}

function isValidArticleShape(candidate: unknown): candidate is Article {
  if (!candidate || typeof candidate !== "object") {
    return false;
  }
  const art = candidate as Partial<Article>;
  return (
    typeof art.id === "string" &&
    art.id.trim().length > 0 &&
    typeof art.title === "string" &&
    art.title.trim().length > 0 &&
    typeof art.url === "string" &&
    art.url.trim().length > 0 &&
    typeof art.source === "string" &&
    art.source.trim().length > 0
  );
}

function normalizeRecommendationItem(
  raw: RecommendedArticleItem,
  mode: string
): RecommendedArticleItem | null {
  if (!raw || typeof raw !== "object" || !isValidArticleShape(raw.article)) {
    return null;
  }

  const rawScore = Number(raw.score);
  const safeScore = Number.isFinite(rawScore)
    ? Math.min(100, Math.max(0, Math.round(rawScore)))
    : 0;

  const fallbackReason =
    mode === "general_fallback"
      ? "Recent coverage across PulseWire feeds."
      : "Matched to your PulseWire reading feed.";

  const explanation =
    typeof raw.explanation === "string" && raw.explanation.trim().length > 0
      ? raw.explanation.trim()
      : fallbackReason;

  return {
    article: raw.article,
    score: safeScore,
    explanation,
    matchedSignals: Array.isArray(raw.matchedSignals) ? raw.matchedSignals : [],
  };
}

function describeMode(mode: string | undefined): {
  badge: string;
  description: string;
  isPersonalized: boolean;
} {
  if (mode === "personalized") {
    return {
      badge: "Personalized",
      description:
        "Selected for you using your followed sections, saved bookmarks, and recent reading activity.",
      isPersonalized: true,
    };
  }
  if (mode === "preferences_fallback") {
    return {
      badge: "Based on Preferences",
      description:
        "Using your selected category and topic preferences until you save or read more stories.",
      isPersonalized: false,
    };
  }
  return {
    badge: "General News Fallback",
    description:
      "Showing recent PulseWire coverage because no saved preferences or reading activity are available yet.",
    isPersonalized: false,
  };
}

interface RecommendationsViewProps {
  userId: string;
  isAuthenticated: boolean;
  bookmarkedIds: Set<string>;
  summaries: Record<string, SummarizeResponse>;
  onOpenArticle: (article: Article) => void;
  onToggleBookmark: (article: Article) => void;
  onSummarize: (article: Article) => Promise<void>;
  onRequireSignIn: () => void;
  onGoDiscover: () => void;
}

export function RecommendationsView({
  userId,
  isAuthenticated,
  bookmarkedIds,
  summaries,
  onOpenArticle,
  onToggleBookmark,
  onSummarize,
  onRequireSignIn,
  onGoDiscover,
}: RecommendationsViewProps) {
  const [limit, setLimit] = useState<number>(10);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [authExpired, setAuthExpired] = useState(false);
  const [response, setResponse] =
    useState<PersonalizedRecommendationsResponse | null>(null);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    setRefreshNonce(0);
    setResponse(null);
    setError(null);
    setAuthExpired(false);
  }, [userId]);

  useEffect(() => {
    if (!isAuthenticated || !userId) {
      setLoading(false);
      return;
    }

    const cacheKey = `${userId}:${limit}`;
    const forceNetwork = refreshNonce > 0;

    if (!forceNetwork) {
      const cached = recommendationsCache.get(cacheKey);
      if (cached) {
        setResponse(cached);
        setError(null);
        setAuthExpired(false);
        setLoading(false);
        return;
      }
    }

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);
    setAuthExpired(false);

    newsApi
      .getRecommendations(limit, controller.signal)
      .then((res) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        writeRecommendationsCache(cacheKey, res);
        setResponse(res);
        setError(null);
        setAuthExpired(false);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }
        if (
          err instanceof ApiError &&
          (err.status === 401 || err.status === 403)
        ) {
          setAuthExpired(true);
          setError("Your session has expired. Please sign in again to continue.");
        } else {
          setError(
            "Recommendations are temporarily unavailable. Please try again shortly."
          );
        }
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [userId, isAuthenticated, limit, refreshNonce]);

  const normalizedItems = useMemo(() => {
    if (!response || !Array.isArray(response.recommendations)) {
      return [];
    }
    const mode = response.mode ?? "general_fallback";
    return response.recommendations
      .map((item) => normalizeRecommendationItem(item, mode))
      .filter((item): item is RecommendedArticleItem => item !== null);
  }, [response]);

  const modeInfo = useMemo(
    () => describeMode(response?.mode),
    [response?.mode]
  );

  const handleLimitChange = (next: number) => {
    if (next === limit) return;
    setRefreshNonce(0);
    setLimit(next);
  };

  const handleRefresh = () => {
    setRefreshNonce((prev) => prev + 1);
  };

  return (
    <main className="mx-auto w-full max-w-7xl flex-1 px-4 py-7 sm:px-6 lg:px-8">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-stone-200 pb-6 sm:flex-row sm:items-end dark:border-slate-800">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-indigo-200 bg-indigo-50 px-3 py-1 text-xs font-semibold text-indigo-800 dark:border-indigo-900/60 dark:bg-indigo-950/50 dark:text-indigo-300">
            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
            {response ? modeInfo.badge : "Personalized Feed"}
          </div>
          <h1 className="font-editorial mt-2 text-2xl font-bold text-slate-900 sm:text-3xl dark:text-slate-100">
            For You
          </h1>
          <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
            {response
              ? modeInfo.description
              : "Curated story recommendations tailored to your PulseWire interests."}
          </p>
          <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">
            Recommendation scores (0–100 rank) indicate relative relevance, not a probability.
          </p>
        </div>

        <div className="flex items-center gap-2 self-start sm:self-end">
          <label
            htmlFor="recommendations-limit-select"
            className="text-xs font-medium text-slate-600 dark:text-slate-300"
          >
            Show
          </label>
          <select
            id="recommendations-limit-select"
            aria-label="Maximum recommendations to display"
            value={limit}
            onChange={(e) => handleLimitChange(Number(e.target.value))}
            className="rounded-lg border border-stone-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 focus-visible:outline-2 focus-visible:outline-slate-900 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
          >
            {LIMIT_OPTIONS.map((opt) => (
              <option key={opt} value={opt}>
                Top {opt}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={handleRefresh}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-stone-50 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
          >
            <RefreshCw
              className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`}
              aria-hidden="true"
            />
            Refresh
          </button>
        </div>
      </div>

      {/* Mode disclosure when in preferences/general fallback */}
      {!loading && !error && response && !modeInfo.isPersonalized && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-stone-200 bg-white px-4 py-3 text-xs text-slate-700 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-300"
        >
          <Info
            className="mt-0.5 h-4 w-4 shrink-0 text-indigo-600 dark:text-indigo-400"
            aria-hidden="true"
          />
          <p className="leading-relaxed">
            <strong>{modeInfo.badge}:</strong> {modeInfo.description}
          </p>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading recommendations"
          className="mt-6 grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3"
        >
          <span className="sr-only">Loading your recommendations...</span>
          {Array.from({ length: 3 }).map((_, idx) => (
            <ArticleSkeleton key={idx} />
          ))}
        </div>
      )}

      {/* Error / Session Expired State */}
      {!loading && error && (
        <div
          role="alert"
          className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <div className="flex items-start gap-3">
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400"
              aria-hidden="true"
            />
            <div>
              <h2 className="text-sm font-semibold">
                {authExpired
                  ? "Authentication required"
                  : "Unable to load For You feed"}
              </h2>
              <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                {error}
              </p>
              <div className="mt-3 flex flex-wrap gap-2">
                {authExpired ? (
                  <button
                    type="button"
                    onClick={onRequireSignIn}
                    className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 dark:bg-indigo-600"
                  >
                    Sign in again
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={handleRefresh}
                    className="rounded-lg bg-rose-700 px-3.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-900"
                  >
                    Try again
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && normalizedItems.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900">
          <Sparkles
            className="mx-auto h-8 w-8 text-slate-400"
            aria-hidden="true"
          />
          <h2 className="mt-3 text-base font-semibold text-slate-900 dark:text-slate-100">
            No recommendations available right now
          </h2>
          <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Browse the latest headlines in Discover or save articles to build new recommendations.
          </p>
          <button
            type="button"
            onClick={onGoDiscover}
            className="mt-5 inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 dark:bg-indigo-600"
          >
            <Compass className="h-3.5 w-3.5" aria-hidden="true" />
            Explore Discover
          </button>
        </div>
      )}

      {/* Populated Recommendations */}
      {!loading && !error && normalizedItems.length > 0 && (
        <section aria-labelledby="for-you-list-heading" className="mt-6">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <h2
              id="for-you-list-heading"
              className="text-sm font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400"
            >
              Recommended Stories ({normalizedItems.length})
            </h2>
            {response && response.excludedCount > 0 && (
              <span className="text-xs text-slate-500 dark:text-slate-400">
                Filtered out {response.excludedCount} already saved or read{" "}
                {response.excludedCount === 1 ? "article" : "articles"}
              </span>
            )}
          </div>

          <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
            {normalizedItems.map((item) => (
              <div key={item.article.id} className="flex min-w-0 flex-col gap-2">
                <div className="flex items-start justify-between gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs dark:border-slate-800 dark:bg-slate-900">
                  <span className="min-w-0 flex-1 line-clamp-2 font-medium text-slate-700 dark:text-slate-200">
                    {item.explanation}
                  </span>
                  <span
                    aria-label={`Recommendation score ${item.score} out of 100`}
                    className="shrink-0 rounded-full bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300"
                  >
                    Score {item.score}
                  </span>
                </div>

                <ArticleCard
                  article={item.article}
                  isBookmarked={
                    isAuthenticated && bookmarkedIds.has(item.article.id)
                  }
                  summary={summaries[item.article.id]}
                  onOpenArticle={onOpenArticle}
                  onToggleBookmark={onToggleBookmark}
                  onSummarize={onSummarize}
                />
              </div>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
