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
  variant?: "default" | "featured" | "secondary";
}

function getCategoryBadgeClasses(category: string): string {
  switch (category) {
    case "Tech":
      return "bg-[#1E3A8A] text-white";
    case "Finance":
      return "bg-[#059669] text-white";
    case "Sports":
      return "bg-amber-700 text-white";
    default:
      return "bg-[#111827] text-white";
  }
}

export function ArticleCard({
  article,
  isBookmarked,
  summary,
  onOpenArticle,
  onToggleBookmark,
  onSummarize,
  extraMetaLabel,
  variant = "default",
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
  const isFeatured = variant === "featured";
  const isSecondary = variant === "secondary";

  return (
    <article
      className={`pw-card group flex overflow-hidden rounded-xl ${
        isFeatured
          ? "flex-col lg:grid lg:grid-cols-12"
          : "h-full flex-col"
      }`}
    >
      <button
        type="button"
        onClick={() => onOpenArticle(article)}
        className={`relative block overflow-hidden bg-[#F3F4F6] text-left focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#1E3A8A] dark:bg-slate-800 ${
          isFeatured
            ? "aspect-[16/9] w-full lg:col-span-7 lg:aspect-auto lg:min-h-[340px]"
            : isSecondary
              ? "aspect-[16/9] w-full shrink-0"
              : "aspect-[16/10] w-full shrink-0"
        }`}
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
          <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-[#F3F4F6] text-[#6B7280] dark:bg-slate-800 dark:text-slate-400">
            <span className="flex h-10 w-10 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#111827] dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200">
              <Newspaper className="h-5 w-5 stroke-[1.6]" aria-hidden="true" />
            </span>
            <span className="text-xs font-medium text-[#6B7280] dark:text-slate-400">
              {article.source}
            </span>
          </div>
        )}
        <span
          className={`absolute top-3 left-3 rounded-md px-2 py-0.5 text-[11px] font-semibold tracking-wide ${getCategoryBadgeClasses(
            article.category
          )}`}
        >
          {article.category}
        </span>
      </button>

      <div
        className={`flex flex-1 flex-col p-5 ${
          isFeatured ? "justify-between sm:p-6 lg:col-span-5" : ""
        }`}
      >
        <div>
          {isFeatured && (
            <span className="mb-2 inline-block text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A] dark:text-blue-400">
              Lead Story
            </span>
          )}

          <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#6B7280] dark:text-slate-400">
            <span className="font-semibold text-[#111827] dark:text-slate-200">
              {article.source}
            </span>
            <span aria-hidden="true">·</span>
            <time dateTime={article.publishedAt}>
              {formatPublishedDate(article.publishedAt)}
            </time>
            {extraMetaLabel && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-medium text-[#059669] dark:text-emerald-400">
                  {extraMetaLabel}
                </span>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenArticle(article)}
            className="block w-full text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:focus-visible:outline-[#2563EB]"
          >
            <h3
              className={`font-editorial font-semibold text-[#111827] transition-colors duration-200 group-hover:text-[#1E3A8A] dark:text-white dark:group-hover:text-blue-300 ${
                isFeatured
                  ? "text-2xl leading-[1.2] sm:text-3xl"
                  : isSecondary
                    ? "line-clamp-3 text-xl leading-snug sm:text-2xl"
                    : "line-clamp-3 text-lg leading-snug sm:text-xl"
              }`}
            >
              {article.title}
            </h3>
          </button>

          {article.description && (
            <p
              className={`mt-2.5 text-sm leading-relaxed text-[#6B7280] dark:text-slate-300 ${
                isFeatured ? "line-clamp-4" : "line-clamp-3"
              }`}
            >
              {article.description}
            </p>
          )}

          {summary && summaryExpanded && (
            <div className="pw-ai-surface mt-4 rounded-lg border p-3.5">
              <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#111827] dark:text-slate-100">
                  <Sparkles
                    className="h-3.5 w-3.5 text-[#1E3A8A] dark:text-blue-400"
                    aria-hidden="true"
                  />
                  {summary.summaryLength
                    ? `${summary.summaryLength.charAt(0).toUpperCase()}${summary.summaryLength.slice(1)} Summary`
                    : "AI Summary"}
                </span>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                    summary.isFallback
                      ? "border border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-800/50 dark:bg-amber-950/50 dark:text-amber-200"
                      : "border border-[#1E3A8A]/20 bg-[#1E3A8A]/10 text-[#1E3A8A] dark:border-blue-800 dark:bg-blue-950/40 dark:text-blue-300"
                  }`}
                >
                  {summary.isFallback ? "Extractive Fallback" : "Gemini AI"}
                </span>
              </div>
              <ul className="space-y-1.5 text-xs leading-relaxed text-[#111827] dark:text-slate-300">
                {summary.bullets.map((bullet, idx) => (
                  <li key={idx} className="flex gap-2">
                    <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-[#2563EB]" />
                    <span>{bullet}</span>
                  </li>
                ))}
              </ul>
              {summary.disclaimer && (
                <p className="mt-2 border-t border-[#E5E7EB] pt-1.5 text-[10px] text-[#6B7280] dark:border-slate-700 dark:text-slate-400">
                  {summary.disclaimer}
                </p>
              )}
            </div>
          )}

          {summaryError && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-[#DC2626] dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              <span>{summaryError}</span>
              <button
                type="button"
                onClick={handleSummarizeClick}
                className="shrink-0 font-semibold underline hover:opacity-80"
              >
                Retry
              </button>
            </div>
          )}
        </div>

        <div className="mt-5 flex items-center justify-between gap-2 border-t border-[#E5E7EB] pt-3.5 dark:border-slate-800">
          <button
            type="button"
            onClick={handleSummarizeClick}
            disabled={summarizing}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-semibold text-[#1E3A8A] transition-colors duration-200 hover:border-[#1E3A8A]/35 hover:bg-[#1E3A8A]/5 disabled:opacity-60 dark:border-slate-700 dark:bg-slate-800 dark:text-blue-300 dark:hover:border-blue-500/40 dark:hover:bg-slate-700"
          >
            {summarizing ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                Summarizing...
              </>
            ) : summary ? (
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                {summaryExpanded ? "Hide Summary" : "Show Summary"}
                {summaryExpanded ? (
                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                )}
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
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
              className={`inline-flex items-center justify-center rounded-lg border p-2 transition-colors duration-200 ${
                isBookmarked
                  ? "border-amber-200 bg-amber-50 text-amber-700 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-300"
                  : "border-[#E5E7EB] bg-white text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:text-white"
              }`}
            >
              <Bookmark
                className={`h-4 w-4 ${isBookmarked ? "fill-current" : ""}`}
                aria-hidden="true"
              />
            </button>

            <button
              type="button"
              onClick={() => onOpenArticle(article)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1E3A8A] px-3.5 py-1.5 text-xs font-semibold text-white transition-colors duration-200 hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
            >
              <BookOpen className="h-3.5 w-3.5" aria-hidden="true" />
              Read
            </button>
          </div>
        </div>
      </div>
    </article>
  );
}
