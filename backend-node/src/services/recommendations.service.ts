import type { Db } from "mongodb";
import { EnvConfig, loadEnvConfig, validateGNewsConfig, validateNewsApiConfig } from "../config/env";
import type {
  Article,
  NewsCategory,
  PersonalizedRecommendationsResponse,
  RecommendationPersonalizationMode,
  RecommendationSignalType,
  RecommendedArticleItem,
} from "../models/news.model";
import { NEWS_CATEGORIES, PublicUser } from "../models/user.model";
import type { HistoryRecord, SavedArticleRecord } from "../models/userData.model";
import {
  listBookmarksByUser,
  listHistoryByUser,
} from "../repositories/userData.repository";
import {
  deduplicateArticles,
  sortArticlesNewestFirst,
} from "../utils/articleNormalization";
import {
  ArticleCache,
  articleCache as defaultArticleCache,
} from "./articleCache.service";
import { NewsService } from "./news.service";

export const RECOMMENDATION_WEIGHTS = {
  explicitPreferences: 0.4,
  bookmarkAffinity: 0.3,
  historyAffinity: 0.2,
  recency: 0.1,
} as const;

export const MAX_USER_SIGNAL_RECORDS = 50;
export const MAX_CANDIDATE_ARTICLES = 160;
const MIN_CACHE_CANDIDATES_FOR_SKIP_FETCH = 12;

const HTML_TAG_RE = /<[^>]*>/g;
const STOPWORDS = new Set([
  "about",
  "after",
  "amid",
  "and",
  "are",
  "article",
  "articles",
  "because",
  "been",
  "before",
  "between",
  "breaking",
  "but",
  "click",
  "complete",
  "could",
  "coverage",
  "daily",
  "detail",
  "detailed",
  "details",
  "during",
  "excerpt",
  "first",
  "for",
  "from",
  "global",
  "have",
  "here",
  "highlights",
  "into",
  "its",
  "latest",
  "more",
  "most",
  "new",
  "news",
  "newsletter",
  "not",
  "now",
  "other",
  "over",
  "overview",
  "read",
  "reading",
  "recent",
  "report",
  "reported",
  "reports",
  "reuters",
  "said",
  "says",
  "some",
  "story",
  "subscribe",
  "summary",
  "than",
  "that",
  "text",
  "the",
  "their",
  "them",
  "then",
  "there",
  "these",
  "they",
  "this",
  "those",
  "through",
  "today",
  "under",
  "update",
  "updates",
  "very",
  "was",
  "were",
  "what",
  "when",
  "where",
  "which",
  "while",
  "who",
  "why",
  "will",
  "with",
  "world",
  "would",
  "year",
  "years",
]);

const ALLOWED_TWO_CHAR_TOKENS = new Set([
  "ai",
  "ev",
  "f1",
  "uk",
  "us",
  "eu",
  "un",
  "5g",
  "6g",
]);

export interface RecommendationsServiceDeps {
  db?: Db;
  config?: EnvConfig;
  articleCache?: ArticleCache;
  newsService?: Pick<NewsService, "getCategoryNewsFeed">;
  listBookmarksFn?: typeof listBookmarksByUser;
  listHistoryFn?: typeof listHistoryByUser;
  now?: () => number;
}

function cleanPlainText(raw: string | undefined | null): string {
  if (typeof raw !== "string") {
    return "";
  }
  return raw.replace(HTML_TAG_RE, " ").replace(/\s+/g, " ").trim();
}

function canonicalUrl(rawUrl: string | undefined | null): string {
  const trimmed = (rawUrl ?? "").trim();
  if (!trimmed) {
    return "";
  }
  try {
    const parsed = new URL(trimmed);
    for (const key of Array.from(parsed.searchParams.keys())) {
      const lower = key.toLowerCase();
      if (
        lower.startsWith("utm_") ||
        lower.startsWith("fbclid") ||
        lower.startsWith("gclid")
      ) {
        parsed.searchParams.delete(key);
      }
    }
    parsed.hash = "";
    const path = parsed.pathname.replace(/\/+$/, "") || "/";
    return `${parsed.protocol.toLowerCase()}//${parsed.hostname.toLowerCase()}${path}${parsed.search}`;
  } catch {
    return trimmed.toLowerCase();
  }
}

function tokenizeKeywords(text: string): string[] {
  const cleaned = cleanPlainText(text).toLowerCase();
  if (!cleaned) {
    return [];
  }
  const tokens = cleaned.match(/[a-z0-9]+/g) ?? [];
  const out: string[] = [];
  const seen = new Set<string>();

  for (let tok of tokens) {
    if (tok.length >= 5 && tok.endsWith("s") && !tok.endsWith("ss") && !tok.endsWith("us") && !tok.endsWith("is")) {
      tok = tok.slice(0, -1);
    }
    if (STOPWORDS.has(tok) || /^\d+$/.test(tok)) {
      continue;
    }
    if (tok.length === 2 && !ALLOWED_TWO_CHAR_TOKENS.has(tok)) {
      continue;
    }
    if (tok.length < 2) {
      continue;
    }
    if (!seen.has(tok)) {
      seen.add(tok);
      out.push(tok);
    }
  }
  return out;
}

function extractArticleKeywords(article: Pick<Article, "title" | "description">): Set<string> {
  return new Set([
    ...tokenizeKeywords(article.title),
    ...tokenizeKeywords(article.description),
  ]);
}

function isValidCandidateArticle(article: Article | null | undefined): article is Article {
  if (!article || typeof article !== "object") {
    return false;
  }
  return (
    typeof article.id === "string" &&
    article.id.trim().length > 0 &&
    typeof article.title === "string" &&
    article.title.trim().length > 0 &&
    typeof article.url === "string" &&
    article.url.trim().length > 0 &&
    typeof article.source === "string" &&
    article.source.trim().length > 0
  );
}

function computeRecencyScore(publishedAt: string | undefined, nowMs: number): number {
  if (typeof publishedAt !== "string" || publishedAt.trim().length === 0) {
    return 0.25;
  }
  const parsed = Date.parse(publishedAt.trim());
  if (!Number.isFinite(parsed)) {
    return 0.25;
  }
  const ageHours = Math.max(0, (nowMs - parsed) / (60 * 60 * 1000));
  return Math.pow(0.5, ageHours / 24);
}

interface UserInterestProfile {
  preferredCategories: Set<string>;
  defaultCategory: string | null;
  preferredTopicKeywords: Map<string, string>; // normalized token -> original phrase
  bookmarkCategoryScores: Map<string, number>;
  bookmarkTopicCounts: Map<string, number>;
  historyCategoryScores: Map<string, number>;
  historyTopicCounts: Map<string, number>;
  hasExplicitPreferences: boolean;
  hasBookmarks: boolean;
  hasHistory: boolean;
  excludedIds: Set<string>;
  excludedUrls: Set<string>;
  excludedTitles: Set<string>;
}

function buildUserInterestProfile(
  user: PublicUser,
  bookmarks: readonly SavedArticleRecord[],
  history: readonly HistoryRecord[],
  nowMs: number
): UserInterestProfile {
  const preferredCategories = new Set<string>();
  const rawPreferredCats = Array.isArray(user.preferences?.preferredCategories)
    ? user.preferences.preferredCategories
    : [];
  for (const cat of rawPreferredCats) {
    if (typeof cat === "string" && cat.trim()) {
      preferredCategories.add(cat.trim());
    }
  }

  const defaultCategory =
    typeof user.preferences?.defaultCategory === "string" &&
    user.preferences.defaultCategory.trim()
      ? user.preferences.defaultCategory.trim()
      : null;
  if (defaultCategory) {
    preferredCategories.add(defaultCategory);
  }

  const preferredTopicKeywords = new Map<string, string>();
  const rawTopics = Array.isArray(user.preferences?.preferredTopics)
    ? user.preferences.preferredTopics
    : [];
  for (const topic of rawTopics) {
    if (typeof topic !== "string") continue;
    const trimmed = topic.trim();
    if (!trimmed) continue;
    for (const tok of tokenizeKeywords(trimmed)) {
      if (!preferredTopicKeywords.has(tok)) {
        preferredTopicKeywords.set(tok, trimmed);
      }
    }
  }

  const excludedIds = new Set<string>();
  const excludedUrls = new Set<string>();
  const excludedTitles = new Set<string>();

  const trackExcluded = (articleId: string, article?: Article) => {
    if (articleId) excludedIds.add(articleId);
    if (article?.id) excludedIds.add(article.id);
    const url = canonicalUrl(article?.url);
    if (url) excludedUrls.add(url);
    const cleanTitle = cleanPlainText(article?.title).toLowerCase();
    if (cleanTitle) excludedTitles.add(cleanTitle);
  };

  // Bookmark affinities
  const bookmarkCategoryCounts = new Map<string, number>();
  const bookmarkTopicCounts = new Map<string, number>();
  let totalValidBookmarks = 0;

  for (const record of bookmarks) {
    trackExcluded(record.articleId, record.article);
    if (!record.article || typeof record.article !== "object") continue;
    totalValidBookmarks += 1;
    const cat = cleanPlainText(record.article.category);
    if (cat) {
      bookmarkCategoryCounts.set(cat, (bookmarkCategoryCounts.get(cat) ?? 0) + 1);
    }
    for (const kw of extractArticleKeywords(record.article)) {
      bookmarkTopicCounts.set(kw, (bookmarkTopicCounts.get(kw) ?? 0) + 1);
    }
  }

  const bookmarkCategoryScores = new Map<string, number>();
  if (totalValidBookmarks > 0) {
    for (const [cat, count] of bookmarkCategoryCounts.entries()) {
      bookmarkCategoryScores.set(cat, count / totalValidBookmarks);
    }
  }

  // History affinities (recency-weighted by viewedAt)
  const historyCategoryWeightSum = new Map<string, number>();
  const historyTopicCounts = new Map<string, number>();
  let totalHistoryWeight = 0;

  for (const record of history) {
    trackExcluded(record.articleId, record.article);
    if (!record.article || typeof record.article !== "object") continue;
    const viewedMs = Date.parse(record.viewedAt ?? "");
    const decay = Number.isFinite(viewedMs)
      ? Math.pow(0.5, Math.max(0, (nowMs - viewedMs) / (72 * 60 * 60 * 1000)))
      : 0.5;
    totalHistoryWeight += decay;

    const cat = cleanPlainText(record.article.category);
    if (cat) {
      historyCategoryWeightSum.set(
        cat,
        (historyCategoryWeightSum.get(cat) ?? 0) + decay
      );
    }
    for (const kw of extractArticleKeywords(record.article)) {
      historyTopicCounts.set(kw, (historyTopicCounts.get(kw) ?? 0) + 1);
    }
  }

  const historyCategoryScores = new Map<string, number>();
  if (totalHistoryWeight > 0) {
    for (const [cat, w] of historyCategoryWeightSum.entries()) {
      historyCategoryScores.set(cat, w / totalHistoryWeight);
    }
  }

  return {
    preferredCategories,
    defaultCategory,
    preferredTopicKeywords,
    bookmarkCategoryScores,
    bookmarkTopicCounts,
    historyCategoryScores,
    historyTopicCounts,
    hasExplicitPreferences:
      preferredCategories.size > 0 || preferredTopicKeywords.size > 0,
    hasBookmarks: totalValidBookmarks > 0,
    hasHistory: totalHistoryWeight > 0,
    excludedIds,
    excludedUrls,
    excludedTitles,
  };
}

function buildRecommendationExplanation(params: {
  article: Article;
  explicitCategoryMatched: boolean;
  matchedPreferredTopics: string[];
  bookmarkCategoryScore: number;
  matchedBookmarkKeywords: string[];
  historyCategoryScore: number;
  matchedHistoryKeywords: string[];
  mode: RecommendationPersonalizationMode;
}): { explanation: string; matchedSignals: RecommendationSignalType[] } {
  const matchedSignals: RecommendationSignalType[] = [];

  if (params.explicitCategoryMatched) matchedSignals.push("preferred_category");
  if (params.matchedPreferredTopics.length > 0) matchedSignals.push("preferred_topic");
  if (params.bookmarkCategoryScore > 0) matchedSignals.push("bookmark_category");
  if (params.matchedBookmarkKeywords.length > 0) matchedSignals.push("bookmark_topic");
  if (params.historyCategoryScore > 0) matchedSignals.push("history_category");
  if (params.matchedHistoryKeywords.length > 0) matchedSignals.push("history_topic");
  matchedSignals.push("recency");

  // Pick the highest-precision truthful reason derived directly from fired signals.
  if (params.matchedBookmarkKeywords.length > 0) {
    return {
      explanation: `Similar to topics in your saved articles (${params.matchedBookmarkKeywords.slice(0, 2).join(", ")}).`,
      matchedSignals,
    };
  }
  if (params.matchedPreferredTopics.length > 0) {
    return {
      explanation: `Matches your followed topic "${params.matchedPreferredTopics[0]}".`,
      matchedSignals,
    };
  }
  if (params.explicitCategoryMatched) {
    return {
      explanation: `Because you follow ${params.article.category}.`,
      matchedSignals,
    };
  }
  if (params.bookmarkCategoryScore > 0) {
    return {
      explanation: `Because you saved articles in ${params.article.category}.`,
      matchedSignals,
    };
  }
  if (
    params.historyCategoryScore > 0 ||
    params.matchedHistoryKeywords.length > 0
  ) {
    return {
      explanation: `Based on your recent reading in ${params.article.category}.`,
      matchedSignals,
    };
  }

  return {
    explanation:
      params.mode === "general_fallback"
        ? "Recent coverage across PulseWire feeds."
        : "Recent coverage from PulseWire feeds.",
    matchedSignals: ["recency", "general_fallback"],
  };
}

function scoreCandidateArticle(
  article: Article,
  profile: UserInterestProfile,
  mode: RecommendationPersonalizationMode,
  nowMs: number
): RecommendedArticleItem {
  const recency = computeRecencyScore(article.publishedAt, nowMs);

  if (mode === "general_fallback") {
    return {
      article,
      score: Number((recency * 100).toFixed(2)),
      explanation: "Recent coverage across PulseWire feeds.",
      matchedSignals: ["recency", "general_fallback"],
    };
  }

  const candidateKeywords = extractArticleKeywords(article);

  // 1. Explicit preferences component (40%)
  const explicitCategoryMatched = profile.preferredCategories.has(article.category);
  const explicitCatScore = explicitCategoryMatched ? 1 : 0;

  const matchedPreferredTopics: string[] = [];
  for (const kw of candidateKeywords) {
    const label = profile.preferredTopicKeywords.get(kw);
    if (label && !matchedPreferredTopics.includes(label)) {
      matchedPreferredTopics.push(label);
    }
  }
  const explicitTopicScore = Math.min(1, matchedPreferredTopics.length / 2);

  const explicitScore =
    profile.preferredTopicKeywords.size > 0
      ? 0.65 * explicitCatScore + 0.35 * explicitTopicScore
      : explicitCatScore;

  // 2. Bookmark affinity component (30%)
  const bookmarkCategoryScore =
    profile.bookmarkCategoryScores.get(article.category) ?? 0;
  const matchedBookmarkKeywords: string[] = [];
  for (const kw of candidateKeywords) {
    if ((profile.bookmarkTopicCounts.get(kw) ?? 0) > 0) {
      matchedBookmarkKeywords.push(kw);
    }
  }
  matchedBookmarkKeywords.sort(
    (a, b) =>
      (profile.bookmarkTopicCounts.get(b) ?? 0) -
      (profile.bookmarkTopicCounts.get(a) ?? 0)
  );
  const bookmarkTopicScore = Math.min(1, matchedBookmarkKeywords.length / 2);
  const bookmarkScore = profile.hasBookmarks
    ? 0.6 * bookmarkCategoryScore + 0.4 * bookmarkTopicScore
    : 0;

  // 3. Reading history affinity component (20%)
  const historyCategoryScore =
    profile.historyCategoryScores.get(article.category) ?? 0;
  const matchedHistoryKeywords: string[] = [];
  for (const kw of candidateKeywords) {
    if ((profile.historyTopicCounts.get(kw) ?? 0) > 0) {
      matchedHistoryKeywords.push(kw);
    }
  }
  const historyTopicScore = Math.min(1, matchedHistoryKeywords.length / 2);
  const historyScore = profile.hasHistory
    ? 0.65 * historyCategoryScore + 0.35 * historyTopicScore
    : 0;

  // Normalize across active user-signal dimensions so cold/partial users keep meaningful 0..100 ranking scale
  let activeWeightSum = RECOMMENDATION_WEIGHTS.recency;
  let weightedSum = RECOMMENDATION_WEIGHTS.recency * recency;

  if (profile.hasExplicitPreferences) {
    activeWeightSum += RECOMMENDATION_WEIGHTS.explicitPreferences;
    weightedSum += RECOMMENDATION_WEIGHTS.explicitPreferences * explicitScore;
  }
  if (profile.hasBookmarks) {
    activeWeightSum += RECOMMENDATION_WEIGHTS.bookmarkAffinity;
    weightedSum += RECOMMENDATION_WEIGHTS.bookmarkAffinity * bookmarkScore;
  }
  if (profile.hasHistory) {
    activeWeightSum += RECOMMENDATION_WEIGHTS.historyAffinity;
    weightedSum += RECOMMENDATION_WEIGHTS.historyAffinity * historyScore;
  }

  const normalizedScore = activeWeightSum > 0 ? weightedSum / activeWeightSum : recency;
  const finalScore = Number((normalizedScore * 100).toFixed(2));

  const { explanation, matchedSignals } = buildRecommendationExplanation({
    article,
    explicitCategoryMatched,
    matchedPreferredTopics,
    bookmarkCategoryScore,
    matchedBookmarkKeywords,
    historyCategoryScore,
    matchedHistoryKeywords,
    mode,
  });

  return {
    article,
    score: finalScore,
    explanation,
    matchedSignals,
  };
}

function hasProviderConfigured(config: EnvConfig): boolean {
  try {
    validateGNewsConfig(config);
    return true;
  } catch {
    // try newsapi
  }
  try {
    validateNewsApiConfig(config);
    return true;
  } catch {
    return false;
  }
}

export async function getPersonalizedRecommendationsForUser(
  user: PublicUser,
  limit: number,
  deps?: RecommendationsServiceDeps
): Promise<PersonalizedRecommendationsResponse> {
  const nowImpl = deps?.now ?? (() => Date.now());
  const nowMs = nowImpl();
  const targetCache = deps?.articleCache ?? defaultArticleCache;
  const listBookmarksFn = deps?.listBookmarksFn ?? listBookmarksByUser;
  const listHistoryFn = deps?.listHistoryFn ?? listHistoryByUser;

  const userId = user.id;

  // Two bounded, user-scoped indexed queries in parallel; fail gracefully on transient DB errors.
  const [bookmarksOutcome, historyOutcome] = await Promise.allSettled([
    listBookmarksFn(userId, MAX_USER_SIGNAL_RECORDS, { db: deps?.db }),
    listHistoryFn(userId, MAX_USER_SIGNAL_RECORDS, { db: deps?.db }),
  ]);

  const bookmarks =
    bookmarksOutcome.status === "fulfilled" ? bookmarksOutcome.value : [];
  const history =
    historyOutcome.status === "fulfilled" ? historyOutcome.value : [];

  const profile = buildUserInterestProfile(user, bookmarks, history, nowMs);

  let mode: RecommendationPersonalizationMode = "personalized";
  if (!profile.hasBookmarks && !profile.hasHistory) {
    mode = profile.hasExplicitPreferences
      ? "preferences_fallback"
      : "general_fallback";
  }

  // Gather candidate pool primarily from existing bounded ArticleCache to avoid extra provider requests.
  let rawCandidates = targetCache
    .getRecent(MAX_CANDIDATE_ARTICLES)
    .filter(isValidCandidateArticle);

  const countEligible = (items: readonly Article[]) =>
    items.filter((art) => {
      const url = canonicalUrl(art.url);
      const titleKey = cleanPlainText(art.title).toLowerCase();
      return (
        !profile.excludedIds.has(art.id) &&
        (!url || !profile.excludedUrls.has(url)) &&
        (!titleKey || !profile.excludedTitles.has(titleKey))
      );
    }).length;

  // Only populate from newsService feed cache/providers if ArticleCache has sparse eligible coverage
  if (
    deps?.newsService &&
    countEligible(rawCandidates) < MIN_CACHE_CANDIDATES_FOR_SKIP_FETCH
  ) {
    const activeConfig = deps.config ?? loadEnvConfig();
    if (hasProviderConfigured(activeConfig)) {
      const catsToWarm: NewsCategory[] =
        profile.preferredCategories.size > 0
          ? (NEWS_CATEGORIES.filter((c) =>
              profile.preferredCategories.has(c)
            ) as NewsCategory[])
          : ["Tech", "Global"];

      const settledFeeds = await Promise.allSettled(
        catsToWarm.slice(0, 2).map((cat) =>
          deps.newsService!.getCategoryNewsFeed({
            category: cat,
            page: 1,
            limit: 15,
          })
        )
      );

      const extraArticles: Article[] = [];
      for (const res of settledFeeds) {
        if (res.status === "fulfilled") {
          extraArticles.push(...res.value.articles.filter(isValidCandidateArticle));
        }
      }
      if (extraArticles.length > 0) {
        rawCandidates = [...extraArticles, ...rawCandidates];
      }
    }
  }

  // Deduplicate candidates (by ID, canonical URL, and normalized title) and exclude bookmarked/read items.
  const deduped = deduplicateArticles(sortArticlesNewestFirst(rawCandidates));
  const seenCandidateUrls = new Set<string>();
  const eligible: Article[] = [];
  let excludedCount = 0;

  for (const art of deduped) {
    const url = canonicalUrl(art.url);
    const titleKey = cleanPlainText(art.title).toLowerCase();
    if (
      profile.excludedIds.has(art.id) ||
      (url && profile.excludedUrls.has(url)) ||
      (titleKey && profile.excludedTitles.has(titleKey))
    ) {
      excludedCount += 1;
      continue;
    }
    if (url) {
      if (seenCandidateUrls.has(url)) {
        continue;
      }
      seenCandidateUrls.add(url);
    }
    eligible.push(art);
  }

  if (eligible.length === 0) {
    return {
      recommendations: [],
      totalResults: 0,
      limit,
      mode,
      excludedCount,
      candidatesEvaluated: deduped.length,
      generatedAt: new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
      weights: { ...RECOMMENDATION_WEIGHTS },
    };
  }

  const scored = eligible.map((art) =>
    scoreCandidateArticle(art, profile, mode, nowMs)
  );

  scored.sort((a, b) => {
    if (b.score !== a.score) {
      return b.score - a.score;
    }
    const timeA = Date.parse(a.article.publishedAt) || 0;
    const timeB = Date.parse(b.article.publishedAt) || 0;
    if (timeB !== timeA) {
      return timeB - timeA;
    }
    return a.article.id.localeCompare(b.article.id);
  });

  const top = scored.slice(0, limit);

  return {
    recommendations: top,
    totalResults: top.length,
    limit,
    mode,
    excludedCount,
    candidatesEvaluated: deduped.length,
    generatedAt: new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
    weights: { ...RECOMMENDATION_WEIGHTS },
  };
}
