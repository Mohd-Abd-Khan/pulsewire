import { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Clock,
  Info,
  Layers,
  Newspaper,
  RefreshCw,
  TrendingUp,
} from "lucide-react";
import { newsApi } from "../api/client";
import type {
  Article,
  NewsCategory,
  SummarizeResponse,
  TrendingCategoryFilter,
  TrendingTopic,
  TrendingTopicsResponse,
  TrendingWindow,
} from "../types/news";
import { formatPublishedDate } from "../utils/format";
import { ArticleCard } from "./ArticleCard";

const CATEGORY_FILTERS: readonly TrendingCategoryFilter[] = [
  "all",
  "Tech",
  "Finance",
  "Global",
  "Sports",
];
const LIMIT_OPTIONS = [5, 8, 12] as const;
const MAX_CACHE_ENTRIES = 15;

const trendingResponseCache = new Map<string, TrendingTopicsResponse>();

export function clearTrendingCache(): void {
  trendingResponseCache.clear();
}

function writeTrendingCache(key: string, value: TrendingTopicsResponse): void {
  if (trendingResponseCache.has(key)) {
    trendingResponseCache.delete(key);
  }
  trendingResponseCache.set(key, value);
  if (trendingResponseCache.size > MAX_CACHE_ENTRIES) {
    const oldest = trendingResponseCache.keys().next().value;
    if (oldest !== undefined) {
      trendingResponseCache.delete(oldest);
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
    art.url.trim().length > 0
  );
}

function normalizeTopicItem(raw: TrendingTopic, index: number): TrendingTopic | null {
  if (!raw || typeof raw !== "object" || typeof raw.topic !== "string") {
    return null;
  }
  const topicName = raw.topic.trim();
  if (!topicName) {
    return null;
  }

  const rawScore = Number(raw.trendScore);
  const safeScore = Number.isFinite(rawScore)
    ? Math.min(100, Math.max(0, Math.round(rawScore)))
    : 0;

  const sampleArticles = Array.isArray(raw.sampleArticles)
    ? raw.sampleArticles.filter(isValidArticleShape)
    : [];
  const representativeArticle = isValidArticleShape(raw.representativeArticle)
    ? raw.representativeArticle
    : (sampleArticles[0] ?? null);

  return {
    ...raw,
    topic: topicName,
    normalizedKey:
      typeof raw.normalizedKey === "string" && raw.normalizedKey.trim()
        ? raw.normalizedKey.trim()
        : `${topicName.toLowerCase()}-${index}`,
    category:
      typeof raw.category === "string" && raw.category.trim()
        ? raw.category.trim()
        : "Global",
    articleCount:
      Number.isFinite(raw.articleCount) && raw.articleCount >= 0
        ? Math.trunc(raw.articleCount)
        : sampleArticles.length,
    distinctSourceCount:
      Number.isFinite(raw.distinctSourceCount) && raw.distinctSourceCount >= 0
        ? Math.trunc(raw.distinctSourceCount)
        : 0,
    sources: Array.isArray(raw.sources)
      ? raw.sources.filter((s): s is string => typeof s === "string" && s.trim().length > 0)
      : [],
    trendScore: safeScore,
    latestPublishedAt:
      typeof raw.latestPublishedAt === "string" ? raw.latestPublishedAt : "",
    representativeArticle,
    relatedArticleIds: Array.isArray(raw.relatedArticleIds)
      ? raw.relatedArticleIds.filter((id): id is string => typeof id === "string")
      : [],
    sampleArticles,
  };
}

function getTopicKey(topic: TrendingTopic, index: number): string {
  return topic.normalizedKey || `${topic.topic.toLowerCase()}-${index}`;
}

function collectTopicArticles(topic: TrendingTopic): Article[] {
  const collected: Article[] = [];
  const seenIds = new Set<string>();

  const candidates = [
    ...(topic.representativeArticle ? [topic.representativeArticle] : []),
    ...topic.sampleArticles,
  ];
  for (const art of candidates) {
    if (art && !seenIds.has(art.id)) {
      seenIds.add(art.id);
      collected.push(art);
    }
  }
  return collected;
}

interface TrendingViewProps {
  defaultCategory?: NewsCategory | "all";
  isAuthenticated: boolean;
  bookmarkedIds: Set<string>;
  summaries: Record<string, SummarizeResponse>;
  onOpenArticle: (article: Article) => void;
  onToggleBookmark: (article: Article) => void;
  onSummarize: (article: Article) => Promise<void>;
}

export function TrendingView({
  defaultCategory = "all",
  isAuthenticated,
  bookmarkedIds,
  summaries,
  onOpenArticle,
  onToggleBookmark,
  onSummarize,
}: TrendingViewProps) {
  const [windowFilter, setWindowFilter] = useState<TrendingWindow>("24h");
  const [categoryFilter, setCategoryFilter] =
    useState<TrendingCategoryFilter>(defaultCategory);
  const [limit, setLimit] = useState<number>(8);
  const [refreshNonce, setRefreshNonce] = useState(0);

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [response, setResponse] = useState<TrendingTopicsResponse | null>(null);
  const [selectedTopicKey, setSelectedTopicKey] = useState<string | null>(null);

  const requestSeqRef = useRef(0);

  useEffect(() => {
    const cacheKey = `${windowFilter}:${categoryFilter}:${limit}`;
    const forceNetwork = refreshNonce > 0;

    if (!forceNetwork) {
      const cached = trendingResponseCache.get(cacheKey);
      if (cached) {
        setResponse(cached);
        setError(null);
        setLoading(false);
        return;
      }
    }

    const controller = new AbortController();
    const seq = ++requestSeqRef.current;
    setLoading(true);
    setError(null);

    newsApi
      .getTrendingTopics({
        window: windowFilter,
        category: categoryFilter,
        limit,
        signal: controller.signal,
      })
      .then((res) => {
        if (controller.signal.aborted || seq !== requestSeqRef.current) {
          return;
        }
        writeTrendingCache(cacheKey, res);
        setResponse(res);
        setError(null);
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
        setError(
          "Trending topics are temporarily unavailable. Please try again in a moment."
        );
        setLoading(false);
      });

    return () => {
      controller.abort();
    };
  }, [windowFilter, categoryFilter, limit, refreshNonce]);

  const normalizedTopics = useMemo(() => {
    if (!response || !Array.isArray(response.topics)) {
      return [];
    }
    return response.topics
      .map((item, idx) => normalizeTopicItem(item, idx))
      .filter((item): item is TrendingTopic => item !== null);
  }, [response]);

  const selectedTopic = useMemo(() => {
    if (normalizedTopics.length === 0) {
      return null;
    }
    return (
      normalizedTopics.find(
        (topic, idx) => getTopicKey(topic, idx) === selectedTopicKey
      ) ?? normalizedTopics[0]
    );
  }, [normalizedTopics, selectedTopicKey]);

  const activeTopicKey = useMemo(() => {
    if (!selectedTopic) {
      return null;
    }
    const idx = normalizedTopics.indexOf(selectedTopic);
    return idx >= 0 ? getTopicKey(selectedTopic, idx) : null;
  }, [normalizedTopics, selectedTopic]);

  const selectedTopicArticles = useMemo(
    () => (selectedTopic ? collectTopicArticles(selectedTopic) : []),
    [selectedTopic]
  );

  const handleWindowChange = (next: TrendingWindow) => {
    if (next === windowFilter) return;
    setRefreshNonce(0);
    setWindowFilter(next);
  };

  const handleCategoryChange = (next: TrendingCategoryFilter) => {
    if (next === categoryFilter) return;
    setRefreshNonce(0);
    setCategoryFilter(next);
  };

  const handleLimitChange = (next: number) => {
    if (next === limit) return;
    setRefreshNonce(0);
    setLimit(next);
  };

  const handleRefresh = () => {
    setRefreshNonce((prev) => prev + 1);
  };

  const showSevenDayDisclosure =
    !loading &&
    !error &&
    windowFilter === "7d" &&
    (response?.windowCoverage?.isPartialCoverage !== false ||
      Boolean(response?.windowCoverage?.notice));

  return (
    <main className="mx-auto w-full max-w-6xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
      {/* Editorial Trending Header */}
      <div className="rounded-xl border border-[#E5E7EB] bg-white p-5 sm:p-6 dark:border-slate-800 dark:bg-[#111827]">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#1E3A8A] dark:text-blue-400">
              <TrendingUp className="h-3.5 w-3.5" aria-hidden="true" />
              Topic Intelligence
            </span>
            <h1 className="font-editorial mt-1.5 text-2xl font-bold text-[#111827] sm:text-3xl dark:text-white">
              Trending Topics
            </h1>
            <p className="mt-1 text-sm text-[#6B7280] dark:text-slate-300">
              Stories gaining multi-publisher momentum across recent headlines.
            </p>
            <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
              Momentum index (0–100 scale) weighs article volume, publisher diversity, recency, and time spread—not a percentage or probability.
            </p>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-end">
            <label htmlFor="trending-limit-select" className="text-xs font-medium text-[#6B7280] dark:text-slate-300">
              Show
            </label>
            <select
              id="trending-limit-select"
              aria-label="Maximum trending topics to display"
              value={limit}
              onChange={(e) => handleLimitChange(Number(e.target.value))}
              className="rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] px-3 py-1.5 text-xs font-semibold text-[#111827] focus-visible:outline-2 focus-visible:outline-[#1E3A8A] dark:border-slate-700 dark:bg-slate-800 dark:text-white"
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
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#E5E7EB] bg-white px-3.5 py-1.5 text-xs font-semibold text-[#111827] transition-colors hover:bg-[#F3F4F6] disabled:opacity-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? "animate-spin" : ""}`} aria-hidden="true" />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {/* Filters bar */}
      <section
        aria-label="Trending filters"
        className="mt-5 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      >
        <div
          role="group"
          aria-label="Time window"
          className="inline-flex w-fit items-center gap-1 rounded-lg border border-[#E5E7EB] bg-white p-1 dark:border-slate-800 dark:bg-[#111827]"
        >
          {(
            [
              { value: "24h", label: "Last 24 hours" },
              { value: "7d", label: "Last 7 days" },
            ] as const
          ).map((item) => {
            const active = windowFilter === item.value;
            return (
              <button
                key={item.value}
                type="button"
                aria-pressed={active}
                onClick={() => handleWindowChange(item.value)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                  active
                    ? "bg-[#1E3A8A] text-white dark:bg-[#2563EB]"
                    : "text-[#6B7280] hover:bg-[#F3F4F6] hover:text-[#111827] dark:text-slate-300 dark:hover:bg-slate-800"
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </div>

        <div
          role="group"
          aria-label="Topic category filter"
          className="flex flex-wrap items-center gap-2"
        >
          {CATEGORY_FILTERS.map((cat) => {
            const active = categoryFilter === cat;
            return (
              <button
                key={cat}
                type="button"
                aria-pressed={active}
                onClick={() => handleCategoryChange(cat)}
                className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                  active
                    ? "bg-[#1E3A8A] text-white dark:bg-[#2563EB]"
                    : "border border-[#E5E7EB] bg-white text-[#111827] hover:bg-[#F3F4F6] dark:border-slate-800 dark:bg-[#111827] dark:text-slate-200 dark:hover:bg-slate-800"
                }`}
              >
                {cat === "all" ? "All Categories" : cat}
              </button>
            );
          })}
        </div>
      </section>

      {/* Non-alarming 7-day partial coverage disclosure */}
      {showSevenDayDisclosure && (
        <div
          role="status"
          className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50/80 px-4 py-3 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200"
        >
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-700 dark:text-amber-400" aria-hidden="true" />
          <p className="leading-relaxed">
            <strong>7-day window coverage note:</strong> Recent news feeds prioritize breaking coverage and may not contain a full seven-day news archive. Results reflect available recent articles
            {typeof response?.windowCoverage?.actualSpanHours === "number" &&
            response.windowCoverage.actualSpanHours > 0
              ? ` (observed span: ~${response.windowCoverage.actualSpanHours}h)`
              : ""}
            .
          </p>
        </div>
      )}

      {/* Loading State */}
      {loading && (
        <div
          role="status"
          aria-busy="true"
          aria-label="Loading trending topics"
          className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-2"
        >
          <span className="sr-only">Loading trending topics...</span>
          {Array.from({ length: 4 }).map((_, idx) => (
            <div
              key={idx}
              className="rounded-2xl border border-[#E5E7EB] bg-white p-5 animate-pulse dark:border-slate-800 dark:bg-[#111827]"
            >
              <div className="flex items-center justify-between gap-3">
                <div className="h-5 w-24 rounded-full bg-slate-200 dark:bg-slate-800" />
                <div className="h-5 w-20 rounded-full bg-slate-200 dark:bg-slate-800" />
              </div>
              <div className="mt-4 h-6 w-3/4 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-3 h-4 w-1/2 rounded bg-slate-200 dark:bg-slate-800" />
              <div className="mt-4 h-12 w-full rounded-xl bg-slate-100 dark:bg-slate-800/70" />
            </div>
          ))}
        </div>
      )}

      {/* Error State */}
      {!loading && error && (
        <div
          role="alert"
          className="mt-6 rounded-2xl border border-rose-200 bg-rose-50 p-6 text-rose-900 dark:border-rose-900/60 dark:bg-rose-950/40 dark:text-rose-200"
        >
          <div className="flex items-start gap-3">
            <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-rose-600 dark:text-rose-400" aria-hidden="true" />
            <div>
              <h2 className="text-sm font-semibold">Unable to load Trending Topics</h2>
              <p className="mt-1 text-xs leading-relaxed text-rose-700 dark:text-rose-300">
                {error}
              </p>
              <button
                type="button"
                onClick={handleRefresh}
                className="mt-3 rounded-xl bg-rose-700 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-rose-800 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-rose-900"
              >
                Try again
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Empty State */}
      {!loading && !error && normalizedTopics.length === 0 && (
        <div className="mt-6 rounded-2xl border border-dashed border-[#E5E7EB] bg-white p-12 text-center dark:border-slate-800 dark:bg-[#111827]">
          <Layers className="mx-auto h-8 w-8 text-[#64748B]" aria-hidden="true" />
          <h2 className="font-editorial mt-3 text-xl font-bold text-[#172033] dark:text-white">
            No trending topics found right now
          </h2>
          <p className="mt-1 text-sm text-[#64748B] dark:text-slate-400">
            {response?.windowCoverage?.notice ||
              "Not enough overlapping multi-publisher coverage matched your current filters. Try switching categories or the 7-day window."}
          </p>
        </div>
      )}

      {/* Populated Topics + Selected Topic Coverage */}
      {!loading && !error && normalizedTopics.length > 0 && (
        <div className="mt-7 space-y-9">
          <section aria-labelledby="trending-topics-list-heading">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <h2
                id="trending-topics-list-heading"
                className="text-xs font-semibold uppercase tracking-wider text-[#64748B] dark:text-slate-400"
              >
                Ranked Topics ({normalizedTopics.length})
              </h2>
              {response && (
                <span className="tabular-nums text-xs text-[#64748B] dark:text-slate-400">
                  Analyzed {response.deduplicatedArticlesCount ?? response.articlesAnalyzed} unique recent articles
                </span>
              )}
            </div>

            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
              {normalizedTopics.map((item, idx) => {
                const key = getTopicKey(item, idx);
                const isSelected = activeTopicKey === key;
                const rep = item.representativeArticle;

                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={isSelected}
                    onClick={() => setSelectedTopicKey(key)}
                    className={`pw-card group flex w-full min-w-0 flex-col justify-between rounded-xl p-5 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#1E3A8A] ${
                      isSelected
                        ? "border-[#1E3A8A] ring-2 ring-[#1E3A8A]/15 dark:border-[#2563EB] dark:ring-[#2563EB]/25"
                        : ""
                    }`}
                  >
                    <div className="w-full min-w-0">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="tabular-nums inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-[#1E3A8A] px-1.5 text-xs font-bold text-white dark:bg-[#2563EB]">
                            #{idx + 1}
                          </span>
                          <span className="rounded-md border border-[#E5E7EB] bg-[#F9FAFB] px-2.5 py-0.5 text-xs font-semibold text-[#111827] dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200">
                            {item.category}
                          </span>
                        </div>

                        <div
                          aria-label={`Momentum score ${item.trendScore} out of 100`}
                          className="flex items-center gap-2"
                        >
                          <span className="tabular-nums text-xs font-semibold text-[#111827] dark:text-slate-200">
                            Momentum {item.trendScore}
                          </span>
                          <span
                            aria-hidden="true"
                            className="h-2 w-16 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-700"
                          >
                            <span
                              className="block h-full rounded-full bg-[#1E3A8A] dark:bg-[#2563EB]"
                              style={{ width: `${item.trendScore}%` }}
                            />
                          </span>
                        </div>
                      </div>

                      <h3 className="font-editorial mt-3 line-clamp-2 break-words text-xl font-bold text-[#111827] transition-colors group-hover:text-[#1E3A8A] dark:text-white dark:group-hover:text-blue-300">
                        {item.topic}
                      </h3>

                      <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-[#6B7280] dark:text-slate-400">
                        <span className="tabular-nums font-semibold text-[#111827] dark:text-slate-200">
                          {item.articleCount}{" "}
                          {item.articleCount === 1 ? "article" : "articles"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {item.distinctSourceCount}{" "}
                          {item.distinctSourceCount === 1
                            ? "publisher"
                            : "publishers"}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1">
                          <Clock className="h-3 w-3" aria-hidden="true" />
                          {formatPublishedDate(item.latestPublishedAt)}
                        </span>
                      </div>
                    </div>

                    <div className="mt-4 w-full min-w-0 rounded-lg border border-[#E5E7EB] bg-[#F9FAFB] p-3 dark:border-slate-800 dark:bg-slate-800/50">
                      {rep ? (
                        <div className="flex items-start gap-2.5">
                          <Newspaper
                            className="mt-0.5 h-4 w-4 shrink-0 text-[#6B7280]"
                            aria-hidden="true"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="line-clamp-2 break-words text-xs font-semibold text-[#111827] dark:text-slate-200">
                              {rep.title}
                            </p>
                            <p className="mt-1 truncate text-[11px] text-[#6B7280] dark:text-slate-400">
                              {rep.source}
                            </p>
                          </div>
                        </div>
                      ) : (
                        <p className="text-xs text-[#6B7280] dark:text-slate-400">
                          Representative article preview unavailable.
                        </p>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Selected Topic Sample Articles */}
          {selectedTopic && (
            <section
              aria-labelledby="selected-topic-heading"
              className="border-t border-[#E5E7EB] pt-7 dark:border-slate-800"
            >
              <div className="mb-5 flex flex-col justify-between gap-2 sm:flex-row sm:items-end">
                <div>
                  <span className="text-xs font-semibold uppercase tracking-wider text-[#1E3A8A] dark:text-blue-400">
                    Selected Topic Coverage
                  </span>
                  <h2
                    id="selected-topic-heading"
                    className="font-editorial mt-1 text-2xl font-bold text-[#111827] dark:text-white"
                  >
                    {selectedTopic.topic}
                  </h2>
                  {selectedTopic.sources.length > 0 && (
                    <p className="mt-1 text-xs text-[#6B7280] dark:text-slate-400">
                      Covered by: {selectedTopic.sources.slice(0, 6).join(", ")}
                    </p>
                  )}
                </div>
                <span className="tabular-nums text-xs font-medium text-[#6B7280] dark:text-slate-400">
                  {selectedTopicArticles.length}{" "}
                  {selectedTopicArticles.length === 1
                    ? "representative story"
                    : "representative stories"}
                </span>
              </div>

              {selectedTopicArticles.length === 0 ? (
                <div className="rounded-xl border border-dashed border-[#E5E7EB] bg-white p-8 text-center text-sm text-[#6B7280] dark:border-slate-800 dark:bg-[#111827] dark:text-slate-400">
                  No representative articles are available for this topic right now.
                </div>
              ) : (
                <div className="grid grid-cols-1 gap-6 md:grid-cols-2 xl:grid-cols-3">
                  {selectedTopicArticles.map((article) => (
                    <ArticleCard
                      key={article.id}
                      article={article}
                      isBookmarked={
                        isAuthenticated && bookmarkedIds.has(article.id)
                      }
                      summary={summaries[article.id]}
                      onOpenArticle={onOpenArticle}
                      onToggleBookmark={onToggleBookmark}
                      onSummarize={onSummarize}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      )}
    </main>
  );
}
