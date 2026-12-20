import { useState } from "react";
import {
  Bookmark,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Loader2,
  Newspaper,
  Sparkles,
} from "lucide-react";
import type { Article, SummarizeResponse } from "../types/news";
import { formatPublishedDate } from "../utils/format";

interface ArticleCardProps {
  article: Article;
  isBookmarked: boolean;
  summary?: SummarizeResponse;
  onOpenArticle: (article: Article) => void;
  onToggleBookmark: (article: Article) => void;
  onSummarize: (article: Article) => Promise<void>;
  extraMetaLabel?: string;
}

export function ArticleCard({
  article,
  isBookmarked,
  summary,
  onOpenArticle,
  onToggleBookmark,
  onSummarize,
  extraMetaLabel,
}: ArticleCardProps) {
  const [imgError, setImgError] = useState(false);
  const [summarizing, setSummarizing] = useState(false);
  const [summaryError, setSummaryError] = useState<string | null>(null);
  const [summaryExpanded, setSummaryExpanded] = useState(true);

  const handleSummarizeClick = async () => {
    if (summary) {
      setSummaryExpanded((prev) => !prev);
      return;
    }
    if (summarizing) return;

    setSummarizing(true);
    setSummaryError(null);
    try {
      await onSummarize(article);
      setSummaryExpanded(true);
    } catch (err) {
      setSummaryError(
        err instanceof Error ? err.message : "Failed to summarize article."
      );
    } finally {
      setSummarizing(false);
    }
  };

  const showImage = Boolean(article.imageUrl) && !imgError;

  return (
    <article className="group flex flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white transition-shadow hover:shadow-md">
      <button
        type="button"
        onClick={() => onOpenArticle(article)}
        className="relative block h-44 w-full overflow-hidden bg-stone-100 text-left focus:outline-none"
      >
        {showImage ? (
          <img
            src={article.imageUrl ?? undefined}
            alt={article.title}
            loading="lazy"
            onError={() => setImgError(true)}
            className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.02]"
          />
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gradient-to-br from-stone-100 to-stone-200/70 text-slate-400">
            <Newspaper className="h-8 w-8 stroke-[1.5]" />
            <span className="text-xs font-medium text-slate-500">
              {article.source}
            </span>
          </div>
        )}
        <span className="absolute top-3 left-3 rounded-full bg-white/95 px-2.5 py-0.5 text-xs font-semibold text-slate-800 shadow-xs backdrop-blur-xs">
          {article.category}
        </span>
      </button>

      <div className="flex flex-1 flex-col p-5">
        <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-slate-500">
          <span className="font-semibold text-slate-700">{article.source}</span>
          <span>•</span>
          <time dateTime={article.publishedAt}>
            {formatPublishedDate(article.publishedAt)}
          </time>
          {extraMetaLabel && (
            <>
              <span>•</span>
              <span className="text-indigo-700">{extraMetaLabel}</span>
            </>
          )}
        </div>

        <button
          type="button"
          onClick={() => onOpenArticle(article)}
          className="text-left focus:outline-none"
        >
          <h3 className="font-editorial text-xl leading-snug font-semibold text-slate-900 transition-colors group-hover:text-indigo-900">
            {article.title}
          </h3>
        </button>

        {article.description && (
          <p className="mt-2 line-clamp-3 text-sm leading-relaxed text-slate-600">
            {article.description}
          </p>
        )}

        {summary && summaryExpanded && (
          <div className="mt-4 rounded-xl border border-indigo-100 bg-indigo-50/50 p-3.5 dark:border-indigo-900/50 dark:bg-indigo-950/30">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-900 dark:text-indigo-200">
                <Sparkles className="h-3.5 w-3.5 text-indigo-600 dark:text-indigo-400" />
                {summary.summaryLength
                  ? `${summary.summaryLength.charAt(0).toUpperCase()}${summary.summaryLength.slice(1)} Summary`
                  : "AI Summary"}
              </span>
              <span
                className={`rounded px-1.5 py-0.5 text-[10px] font-medium ring-1 ${
                  summary.isFallback
                    ? "bg-amber-50 text-amber-800 ring-amber-200"
                    : "bg-white text-indigo-700 ring-indigo-200/70"
                }`}
              >
                {summary.isFallback ? "Extractive Fallback" : "Gemini AI"}
              </span>
            </div>
            <ul className="space-y-1.5 text-xs leading-relaxed text-slate-700 dark:text-slate-300">
              {summary.bullets.map((bullet, idx) => (
                <li key={idx} className="flex gap-2">
                  <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-indigo-500" />
                  <span>{bullet}</span>
                </li>
              ))}
            </ul>
            {summary.disclaimer && (
              <p className="mt-2 border-t border-indigo-100/80 pt-1.5 text-[10px] text-slate-500 dark:border-indigo-900/40 dark:text-slate-400">
                {summary.disclaimer}
              </p>
            )}
          </div>
        )}

        {summaryError && (
          <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <span>{summaryError}</span>
            <button
              type="button"
              onClick={handleSummarizeClick}
              className="shrink-0 font-semibold underline hover:text-rose-900"
            >
              Retry
            </button>
          </div>
        )}

        <div className="mt-auto flex items-center justify-between gap-2 border-t border-stone-100 pt-4">
          <button
            type="button"
            onClick={handleSummarizeClick}
            disabled={summarizing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 bg-stone-50 px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:border-indigo-200 hover:bg-indigo-50 hover:text-indigo-800 disabled:opacity-60"
          >
            {summarizing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                Summarizing...
              </>
            ) : summary ? (
              <>
                <Sparkles className="h-3.5 w-3.5 text-indigo-600" />
                {summaryExpanded ? "Hide Summary" : "Show Summary"}
                {summaryExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" />
                )}
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                Summarize
              </>
            )}
          </button>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => onToggleBookmark(article)}
              aria-label={isBookmarked ? "Remove bookmark" : "Save bookmark"}
              title={isBookmarked ? "Remove bookmark" : "Save bookmark"}
              className={`inline-flex items-center justify-center rounded-lg border p-2 transition-colors ${
                isBookmarked
                  ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100"
                  : "border-stone-200 bg-white text-slate-500 hover:bg-stone-50 hover:text-slate-900"
              }`}
            >
              <Bookmark
                className={`h-4 w-4 ${isBookmarked ? "fill-current" : ""}`}
              />
            </button>

            <button
              type="button"
              onClick={() => onOpenArticle(article)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Read
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
