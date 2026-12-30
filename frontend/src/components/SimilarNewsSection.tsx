import { useEffect, useRef, useState } from "react";
import { ChevronRight, Layers, Newspaper, RefreshCw } from "lucide-react";
import { ApiError, isValidArticleId, newsApi } from "../api/client";
import type { Article, RelatedArticleItem } from "../types/news";
import { formatPublishedDate } from "../utils/format";

const RELATED_LIMIT = 5;
const MAX_CACHE_ENTRIES = 40;
const relatedNewsCache = new Map<string, RelatedArticleItem[]>();

export function clearRelatedNewsCache(): void {
  relatedNewsCache.clear();
}

function writeCache(articleId: string, items: RelatedArticleItem[]): void {
  if (relatedNewsCache.has(articleId)) {
    relatedNewsCache.delete(articleId);
  }
  relatedNewsCache.set(articleId, items);
  if (relatedNewsCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = relatedNewsCache.keys().next().value;
    if (oldestKey !== undefined) {
      relatedNewsCache.delete(oldestKey);
    }
  }
}

function formatSimilarityPercent(score: number): string | null {
  if (!Number.isFinite(score) || score <= 0) {
    return null;
  }
  const pct = Math.round(Math.min(1, Math.max(0, score)) * 100);
  return `${pct}% match`;
}

type FetchState =
  | { status: "idle" }
  | { status: "invalid" }
  | { status: "loading" }
  | { status: "success"; items: RelatedArticleItem[] }
  | { status: "empty" }
  | { status: "error"; message: string };

interface SimilarNewsSectionProps {
  articleId: string;
  onSelectArticle?: (article: Article) => void;
}

export function SimilarNewsSection({
  articleId,
  onSelectArticle,
}: SimilarNewsSectionProps) {
  const [state, setState] = useState<FetchState>({ status: "idle" });
  const [retryToken, setRetryToken] = useState(0);
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const requestSeqRef = useRef(0);

  useEffect(() => {
    setFailedImages({});
    setRetryToken(0);
  }, [articleId]);

  useEffect(() => {
    if (!isValidArticleId(articleId)) {
      requestSeqRef.current += 1;
      setState({ status: "invalid" });
      return;
    }

    const normalizedId = articleId.trim();
    const isManualRetry = retryToken > 0;

    if (!isManualRetry) {
      const cached = relatedNewsCache.get(normalizedId);
      if (cached) {
        setState(
          cached.length > 0
            ? { status: "success", items: cached }
            : { status: "empty" }
        );
        return;
      }
    }

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    setState({ status: "loading" });

    newsApi
      .getRelatedNews(normalizedId, RELATED_LIMIT, controller.signal)
      .then((response) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        const items = (response.relatedArticles ?? []).slice(0, RELATED_LIMIT);
        writeCache(normalizedId, items);
        setState(
          items.length > 0 ? { status: "success", items } : { status: "empty" }
        );
      })
      .catch((err: unknown) => {
        if (
          controller.signal.aborted ||
          seq !== requestSeqRef.current ||
          (err instanceof Error && err.name === "AbortError")
        ) {
          return;
        }

        if (err instanceof ApiError && err.status === 400) {
          setState({ status: "invalid" });
          return;
        }

        setState({
          status: "error",
          message: "Similar coverage is temporarily unavailable.",
        });
      });

    return () => {
      controller.abort();
    };
  }, [articleId, retryToken]);

  const handleImageError = (id: string) => {
    setFailedImages((prev) => (prev[id] ? prev : { ...prev, [id]: true }));
  };

  return (
    <section
      aria-labelledby="similar-news-heading"
      className="mt-7 border-t border-[#E5E7EB] pt-6 dark:border-slate-800"
    >
      <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-[#1E3A8A]/10 text-[#1E3A8A] dark:bg-blue-500/20 dark:text-blue-300">
            <Layers className="h-4 w-4" aria-hidden="true" />
          </span>
          <h3
            id="similar-news-heading"
            className="font-editorial text-lg font-bold text-[#111827] dark:text-white"
          >
            Similar News
          </h3>
        </div>
        <span className="text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
          Semantic related coverage
        </span>
      </div>

      {state.status === "loading" && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading similar news"
          className="space-y-2.5"
        >
          <span className="sr-only">Loading similar news articles...</span>
          {[0, 1, 2].map((index) => (
            <div
              key={index}
              className="flex items-center gap-3 rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3 animate-pulse dark:border-slate-800 dark:bg-slate-900"
            >
              <div className="h-14 w-20 shrink-0 rounded-lg bg-slate-200 dark:bg-slate-800" />
              <div className="min-w-0 flex-1 space-y-2">
                <div className="h-3 w-28 rounded bg-slate-200 dark:bg-slate-800" />
                <div className="h-4 w-full rounded bg-slate-200 dark:bg-slate-800" />
              </div>
            </div>
          ))}
        </div>
      )}

      {state.status === "invalid" && (
        <div
          role="status"
          className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs text-[#64748B] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          Related coverage is unavailable for this article identifier.
        </div>
      )}

      {state.status === "empty" && (
        <div
          role="status"
          className="rounded-xl border border-[#E5E7EB] bg-[#F7F8FA] p-3.5 text-xs text-[#64748B] dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          No closely related articles found for this story right now.
        </div>
      )}

      {state.status === "error" && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50/70 p-3.5 dark:border-amber-900/60 dark:bg-amber-950/30"
        >
          <p className="text-xs font-medium text-amber-900 dark:text-amber-200">
            {state.message}
          </p>
          <button
            type="button"
            onClick={() => setRetryToken((count) => count + 1)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-amber-900 transition-colors hover:bg-amber-100/70 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-700 dark:border-amber-800 dark:bg-slate-900 dark:text-amber-200"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Try again
          </button>
        </div>
      )}

      {state.status === "success" && (
        <ul className="space-y-2.5" aria-label="Similar news articles">
          {state.items.map((item) => {
            const related = item.article;
            const showThumb = Boolean(related.imageUrl) && !failedImages[related.id];
            const similarityLabel = formatSimilarityPercent(item.similarityScore);

            return (
              <li key={related.id} className="min-w-0">
                  <button
                    type="button"
                    onClick={() => onSelectArticle?.(related)}
                    className="group flex w-full items-start gap-3 rounded-lg border border-[#E5E7EB] bg-white p-3 text-left transition-colors duration-150 hover:border-[#1E3A8A]/35 hover:bg-[#F9FAFB] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] dark:border-slate-800 dark:bg-slate-900 dark:hover:border-blue-500/50 dark:hover:bg-slate-800/80"
                  >
                    <div className="h-14 w-20 shrink-0 overflow-hidden rounded-md bg-[#F3F4F6] dark:bg-slate-800">
                      {showThumb ? (
                        <img
                          src={related.imageUrl!}
                          alt={related.title}
                          onError={() => handleImageError(related.id)}
                          loading="lazy"
                          className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <div className="flex h-full w-full items-center justify-center bg-[#F9FAFB] text-[#6B7280] dark:bg-slate-800 dark:text-slate-400">
                          <Newspaper className="h-5 w-5" aria-hidden="true" />
                        </div>
                      )}
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[11px] font-medium text-[#6B7280] dark:text-slate-400">
                        <span className="max-w-[140px] truncate font-semibold text-[#111827] dark:text-slate-200">
                          {related.source}
                        </span>
                        <span aria-hidden="true">·</span>
                        <time dateTime={related.publishedAt}>
                          {formatPublishedDate(related.publishedAt)}
                        </time>
                        {similarityLabel && (
                          <span className="rounded-md border border-[#059669]/25 bg-[#059669]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#059669] dark:border-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300">
                            {similarityLabel}
                          </span>
                        )}
                      </div>

                      <p className="mt-1 line-clamp-2 break-words text-sm font-semibold leading-snug text-[#111827] transition-colors group-hover:text-[#1E3A8A] dark:text-slate-100 dark:group-hover:text-blue-300">
                        {related.title}
                      </p>
                    </div>

                    <ChevronRight
                      className="mt-1 h-4 w-4 shrink-0 text-slate-300 transition-colors group-hover:text-[#1E3A8A] dark:text-slate-600"
                      aria-hidden="true"
                    />
                  </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
