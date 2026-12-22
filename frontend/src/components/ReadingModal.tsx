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
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 backdrop-blur-xs sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="reading-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          onClose();
        }
      }}
    >
      <div className="relative flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-2xl">
        {/* Top bar */}
        <div className="flex items-center justify-between gap-4 border-b border-stone-200 bg-white px-5 py-3.5 sm:px-6">
          <div className="flex items-center gap-2 text-xs font-medium text-slate-500">
            <span className="rounded-full bg-stone-100 px-2.5 py-0.5 font-semibold text-slate-800">
              {article.category}
            </span>
            <span>•</span>
            <span className="font-semibold text-slate-700">{article.source}</span>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close reading mode"
            className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-stone-200 text-slate-500 transition-colors hover:bg-stone-100 hover:text-slate-900"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div
          ref={bodyScrollRef}
          className="grid flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-12"
        >
          {/* Left: Article reader */}
          <div className="p-5 sm:p-8 lg:col-span-7 lg:border-r lg:border-stone-200">
            <h1
              id="reading-modal-title"
              className="font-editorial text-2xl leading-tight font-bold text-slate-900 sm:text-3xl"
            >
              {article.title}
            </h1>

            <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-slate-500">
              <span>
                By <strong className="font-medium text-slate-700">{article.author}</strong>
              </span>
              <span>•</span>
              <time dateTime={article.publishedAt}>
                {formatExactTimestamp(article.publishedAt)}
              </time>
            </div>

            {showImage ? (
              <div className="mt-5 overflow-hidden rounded-xl border border-stone-200 bg-stone-100">
                <img
                  src={article.imageUrl ?? undefined}
                  alt={article.title}
                  onError={() => setImgError(true)}
                  className="max-h-72 w-full object-cover"
                />
              </div>
            ) : (
              <div className="mt-5 flex h-36 items-center justify-center gap-2 rounded-xl border border-stone-200 bg-stone-100 text-slate-400">
                <Newspaper className="h-6 w-6" />
                <span className="text-xs font-medium">{article.source}</span>
              </div>
            )}

            <div className="mt-6 space-y-4 text-base leading-relaxed text-slate-700">
              {article.description &&
                article.description !== displayBody && (
                  <p className="font-medium text-slate-800">{article.description}</p>
                )}

              {displayBody ? (
                <p>{displayBody}</p>
              ) : (
                <p className="italic text-slate-500">
                  No article excerpt was provided by the external feed.
                </p>
              )}
            </div>

            {!article.hasFullContent && (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 text-xs leading-relaxed text-amber-900">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <div>
                  <span className="font-semibold">Publisher preview only:</span>{" "}
                  The external news API supplies a truncated preview for this story.
                  Read the complete article directly on{" "}
                  <span className="font-medium">{article.source}</span>.
                </div>
              </div>
            )}

            <div className="mt-6 flex flex-wrap items-center gap-2.5 border-t border-stone-200 pt-5">
              <button
                type="button"
                onClick={() => onToggleBookmark(article)}
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                  isBookmarked
                    ? "border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100"
                    : "border-stone-300 bg-white text-slate-700 hover:bg-stone-50"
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
                className={`inline-flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition-colors ${
                  isInHistory
                    ? "border-emerald-200 bg-emerald-50 text-emerald-800 hover:bg-emerald-100"
                    : "border-stone-300 bg-white text-slate-700 hover:bg-stone-50"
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
                className="ml-auto inline-flex items-center gap-2 rounded-xl bg-slate-900 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-slate-800"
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

          {/* Right: Feature 1 - Ask This Article */}
          <div className="bg-stone-50/50 p-5 sm:p-6 lg:col-span-5">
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
