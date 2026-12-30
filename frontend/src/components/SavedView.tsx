import { Bookmark, Clock, Compass, RefreshCw } from "lucide-react";
import type { Article, SummarizeResponse } from "../types/news";
import { formatPublishedDate } from "../utils/format";
import { ArticleCard } from "./ArticleCard";
import { ArticleSkeleton } from "./ArticleSkeleton";

interface SavedItem {
  article: Article;
  timestamp: string;
}

interface SavedViewProps {
  mode: "bookmarks" | "history";
  items: SavedItem[];
  isLoading: boolean;
  error: string | null;
  bookmarkedIds: Set<string>;
  summaries: Record<string, SummarizeResponse>;
  onRetry: () => void;
  onOpenArticle: (article: Article) => void;
  onToggleBookmark: (article: Article) => void;
  onSummarize: (article: Article) => Promise<void>;
  onGoDiscover: () => void;
}

export function SavedView({
  mode,
  items,
  isLoading,
  error,
  bookmarkedIds,
  summaries,
  onRetry,
  onOpenArticle,
  onToggleBookmark,
  onSummarize,
  onGoDiscover,
}: SavedViewProps) {
  const isBookmarks = mode === "bookmarks";

  return (
    <section className="mx-auto max-w-6xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4 rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex items-start gap-4">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#1E3A8A] text-white dark:bg-[#2563EB]">
            {isBookmarks ? (
              <Bookmark className="h-5 w-5" aria-hidden="true" />
            ) : (
              <Clock className="h-5 w-5" aria-hidden="true" />
            )}
          </span>
          <div>
            <span className="text-[11px] font-semibold uppercase tracking-wider text-[#059669] dark:text-emerald-400">
              Personal Library
            </span>
            <h1 className="font-editorial mt-0.5 text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
              {isBookmarks ? "Saved Bookmarks" : "Reading History"}
            </h1>
            <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-400">
              {isBookmarks
                ? "Articles you saved for later reading, persisted in MongoDB."
                : "Stories you opened or logged to your reading history."}
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={onRetry}
          disabled={isLoading}
          className="inline-flex items-center gap-2 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3.5 py-2 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
        >
          <RefreshCw
            className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`}
            aria-hidden="true"
          />
          Refresh
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="mb-6 rounded-xl border border-red-200 bg-red-50 p-5 text-sm text-[#111827] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-200"
        >
          <p className="font-semibold text-[#DC2626] dark:text-red-300">
            Unable to load {mode}
          </p>
          <p className="mt-1 text-xs text-[#6B7280] dark:text-red-300">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg bg-[#DC2626] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-red-700"
          >
            Try Again
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <ArticleSkeleton key={idx} />
          ))}
        </div>
      ) : error ? null : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white p-12 text-center dark:border-slate-800 dark:bg-[#111827]">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[#F9FAFB] text-[#1E3A8A] dark:bg-slate-800 dark:text-blue-400">
            {isBookmarks ? (
              <Bookmark className="h-6 w-6" aria-hidden="true" />
            ) : (
              <Clock className="h-6 w-6" aria-hidden="true" />
            )}
          </div>
          <h3 className="font-editorial mt-4 text-xl font-bold text-[#111827] dark:text-white">
            {isBookmarks ? "No bookmarks saved yet" : "Your reading history is empty"}
          </h3>
          <p className="mx-auto mt-1.5 max-w-md text-sm text-[#6B7280] dark:text-slate-400">
            {isBookmarks
              ? "Click the bookmark icon on any story in Discover to save it here."
              : "Open any article in Reading Mode to record it in your reading history."}
          </p>
          <button
            type="button"
            onClick={onGoDiscover}
            className="mt-6 inline-flex items-center gap-2 rounded-lg bg-[#1E3A8A] px-5 py-2.5 text-xs font-semibold text-white transition-colors hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
          >
            <Compass className="h-4 w-4" aria-hidden="true" />
            Explore News Feed
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
          {items.map(({ article, timestamp }) => (
            <ArticleCard
              key={article.id}
              article={article}
              isBookmarked={bookmarkedIds.has(article.id)}
              summary={summaries[article.id]}
              onOpenArticle={onOpenArticle}
              onToggleBookmark={onToggleBookmark}
              onSummarize={onSummarize}
              extraMetaLabel={`${isBookmarks ? "Saved" : "Read"} ${formatPublishedDate(timestamp)}`}
            />
          ))}
        </div>
      )}
    </section>
  );
}
