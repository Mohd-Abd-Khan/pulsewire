import { useEffect, useRef, useState } from "react";
import {
  Bookmark,
  Check,
  Clock,
  ExternalLink,
  Info,
  Newspaper,
  X,
} from "lucide-react";
import type { Article } from "../types/news";
import { formatExactTimestamp } from "../utils/format";
import { ArticleChatbot } from "./ArticleChatbot";
import { SimilarNewsSection } from "./SimilarNewsSection";

interface ReadingModalProps {
  article: Article | null;
  isBookmarked: boolean;
  isInHistory: boolean;
  isAuthenticated?: boolean;
  onClose: () => void;
  onToggleBookmark: (article: Article) => void;
  onAddToHistory: (article: Article) => void;
  onSelectArticle?: (article: Article) => void;
  onRequireSignIn?: () => void;
}

export function ReadingModal({
  article,
  isBookmarked,
  isInHistory,
  isAuthenticated = true,
  onClose,
  onToggleBookmark,
  onAddToHistory,
  onSelectArticle,
  onRequireSignIn,
}: ReadingModalProps) {
  const [imgError, setImgError] = useState(false);
  const bodyScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setImgError(false);
    if (typeof bodyScrollRef.current?.scrollTo === "function") {
      bodyScrollRef.current.scrollTo({ top: 0, behavior: "smooth" });
    }
  }, [article?.id]);

  useEffect(() => {
    if (!article) return;

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        onClose();
      }
    };
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    window.addEventListener("keydown", handleKeyDown);

    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [article, onClose]);

  if (!article) return null;

  const displayBody =
    article.content && article.content.length >= article.description.length
      ? article.content
      : article.description;

  const showImage = Boolean(article.imageUrl) && !imgError;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#111827]/75 p-2.5 backdrop-blur-sm sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reading-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative flex max-h-[93vh] w-full max-w-6xl flex-col overflow-hidden rounded-xl border border-[#E5E7EB] bg-white shadow-2xl dark:border-slate-800 dark:bg-[#111827]">
        {/* Top editorial bar */}
        <div className="flex items-center justify-between gap-4 border-b border-[#E5E7EB] bg-[#F9FAFB] px-5 py-3.5 sm:px-7 dark:border-slate-800 dark:bg-slate-900">
          <div className="flex flex-wrap items-center gap-2 text-xs font-medium text-[#6B7280] dark:text-slate-400">
            <span className="rounded-md bg-[#1E3A8A] px-2.5 py-0.5 text-[11px] font-semibold text-white dark:bg-[#2563EB]">
              {article.category}
            </span>
            <span aria-hidden="true">·</span>
            <span className="font-semibold text-[#111827] dark:text-slate-200">
              {article.source}
            </span>
            <span aria-hidden="true">·</span>
            <span>Editorial Reader</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close reading mode"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-[#E5E7EB] bg-white text-[#6B7280] transition-colors hover:bg-[#F3F4F6] hover:text-[#111827] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700 dark:hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div
          ref={bodyScrollRef}
          className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12"
        >
          {/* Left: Comfortable Editorial Reader */}
          <div className="bg-white p-5 sm:p-8 lg:col-span-7 lg:border-r lg:border-[#E5E7EB] dark:bg-[#111827] dark:lg:border-slate-800">
            <div className="mx-auto max-w-[65ch]">
              <h1
                id="reading-modal-title"
                className="font-editorial text-2xl leading-[1.18] font-bold text-[#111827] sm:text-4xl dark:text-white"
              >
                {article.title}
              </h1>

              <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-y border-[#E5E7EB] py-3 text-xs text-[#6B7280] dark:border-slate-800 dark:text-slate-400">
                <span>
                  By{" "}
                  <strong className="font-semibold text-[#111827] dark:text-slate-200">
                    {article.author}
                  </strong>
                </span>
                <span aria-hidden="true">·</span>
                <time dateTime={article.publishedAt}>
                  {formatExactTimestamp(article.publishedAt)}
                </time>
              </div>

              {showImage ? (
                <div className="mt-6 overflow-hidden rounded-xl border border-[#E5E7EB] bg-[#F3F4F6] dark:border-slate-800 dark:bg-slate-800">
                  <img
                    src={article.imageUrl ?? undefined}
                    alt={article.title}
                    onError={() => setImgError(true)}
                    className="max-h-80 w-full object-cover"
                  />
                </div>
              ) : (
                <div className="mt-6 flex h-40 items-center justify-center gap-2.5 rounded-xl border border-[#E5E7EB] bg-[#F9FAFB] text-[#6B7280] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
                  <Newspaper className="h-6 w-6" />
                  <span className="text-xs font-semibold">{article.source}</span>
                </div>
              )}

              <div className="mt-6 space-y-4 text-base leading-[1.75] text-[#111827] dark:text-slate-200">
                {article.description &&
                  article.description !== displayBody && (
                    <p className="text-lg leading-relaxed font-medium text-[#111827] dark:text-slate-100">
                      {article.description}
                    </p>
                  )}

                {displayBody ? (
                  <p className="text-[#374151] dark:text-slate-300">{displayBody}</p>
                ) : (
                  <p className="italic text-[#6B7280] dark:text-slate-400">
                    No article excerpt was provided by the external feed.
                  </p>
                )}
              </div>

              {!article.hasFullContent && (
                <div className="mt-6 flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-4 text-xs leading-relaxed text-amber-950 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200">
                  <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" />
                  <div>
                    <span className="font-semibold">Publisher preview only:</span>{" "}
                    The external news API supplies a truncated preview for this story.
                    Read the complete article directly on{" "}
                    <span className="font-semibold">{article.source}</span>.
                  </div>
                </div>
              )}

              <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-[#E5E7EB] pt-5 dark:border-slate-800">
                <button
                  type="button"
                  onClick={() => onToggleBookmark(article)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                    isBookmarked
                      ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100 dark:border-amber-800/60 dark:bg-amber-950/40 dark:text-amber-200"
                      : "border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  <Bookmark
                    className={`h-4 w-4 ${isBookmarked ? "fill-current" : ""}`}
                  />
                  {isBookmarked ? "Bookmarked" : "Bookmark"}
                </button>

                <button
                  type="button"
                  onClick={() => onAddToHistory(article)}
                  className={`inline-flex items-center gap-2 rounded-lg border px-4 py-2 text-xs font-semibold transition-colors ${
                    isInHistory
                      ? "border-[#059669]/30 bg-[#059669]/10 text-[#059669] hover:bg-[#059669]/15 dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300"
                      : "border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                  }`}
                >
                  {isInHistory ? (
                    <>
                      <Check className="h-4 w-4" />
                      In Reading History
                    </>
                  ) : (
                    <>
                      <Clock className="h-4 w-4" />
                      Add to History
                    </>
                  )}
                </button>

                <a
                  href={article.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ml-auto inline-flex items-center gap-2 rounded-lg bg-[#1E3A8A] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#172554] dark:bg-[#2563EB] dark:hover:bg-[#1D4ED8]"
                >
                  Read Original at {article.source}
                  <ExternalLink className="h-3.5 w-3.5" />
                </a>
              </div>

              <SimilarNewsSection
                articleId={article.id}
                onSelectArticle={onSelectArticle}
              />
            </div>
          </div>

          {/* Right: Dedicated AI Research Workspace */}
          <div className="bg-[#F9FAFB] p-4 sm:p-6 lg:col-span-5 dark:bg-[#0B1120]">
            <ArticleChatbot
              key={article.id}
              article={article}
              isAuthenticated={isAuthenticated}
              onRequireSignIn={onRequireSignIn}
            />
          </div>
        </div>
      </div>
    </div>
  );
}
