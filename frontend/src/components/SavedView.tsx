import { Bookmark, Clock, RefreshCw } from "lucide-react";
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
    <section className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-4 border-b border-stone-200 pb-4">
        <div className="flex items-center gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-white border border-stone-200 text-slate-800 shadow-2xs">
            {isBookmarks ? (
              <Bookmark className="h-5 w-5" />
            ) : (
              <Clock className="h-5 w-5" />
            )}
          </span>
          <div>
            <h1 className="font-editorial text-2xl font-bold text-slate-900">
              {isBookmarks ? "Saved Bookmarks" : "Reading History"}
            </h1>
            <p className="text-sm text-slate-500">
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
          className="inline-flex items-center gap-2 rounded-xl border border-stone-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-stone-50 disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${isLoading ? "animate-spin" : ""}`} />
          Refresh
        </button>
      </div>

      {error && (
        <div className="mb-6 rounded-2xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-800">
          <p className="font-semibold">Unable to load {mode}</p>
          <p className="mt-1 text-xs text-rose-700">{error}</p>
          <button
            type="button"
            onClick={onRetry}
            className="mt-3 rounded-lg bg-rose-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-rose-800"
          >
            Try Again
          </button>
        </div>
      )}

      {isLoading ? (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, idx) => (
            <ArticleSkeleton key={idx} />
          ))}
        </div>
      ) : error ? null : items.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-stone-300 bg-white p-12 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-stone-100 text-slate-500">
            {isBookmarks ? (
              <Bookmark className="h-6 w-6" />
            ) : (
              <Clock className="h-6 w-6" />
            )}
          </div>
          <h3 className="mt-4 text-base font-semibold text-slate-900">
            {isBookmarks ? "No bookmarks saved yet" : "Your reading history is empty"}
          </h3>
          <p className="mt-1 text-sm text-slate-500">
            {isBookmarks
              ? "Click the bookmark icon on any story in Discover to save it here."
              : "Open any article in Reading Mode to record it in your reading history."}
          </p>
          <button
            type="button"
            onClick={onGoDiscover}
            className="mt-5 rounded-xl bg-slate-900 px-4 py-2 text-sm font-medium text-white hover:bg-slate-800"
          >
            Explore News Feed
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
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
