import type { NewsCategory } from "./user.model";

export type { NewsCategory };

export type GNewsCategoryTopic = "technology" | "business" | "world" | "sports";
export type NewsApiCategoryTopic = "technology" | "business" | "general" | "sports";
export type NewsProviderName = "gnews" | "newsapi";
export type AggregatedProviderLabel = NewsProviderName | "combined";

export interface ProviderFetchMetadata {
  status: "ok" | "failed" | "unconfigured";
  count: number;
  note?: string;
}

export const CATEGORY_ALIASES: Readonly<Record<string, NewsCategory>> = {
  tech: "Tech",
  technology: "Tech",
  finance: "Finance",
  business: "Finance",
  global: "Global",
  world: "Global",
  general: "Global",
  sports: "Sports",
  sport: "Sports",
};

export const GNEWS_CATEGORY_MAP: Readonly<
  Record<NewsCategory, GNewsCategoryTopic>
> = {
  Tech: "technology",
  Finance: "business",
  Global: "world",
  Sports: "sports",
};

/**
 * NewsAPI /v2/top-headlines category mapping.
 * Note: "general" with a country filter returns regional headlines for that country
 * rather than true worldwide coverage.
 */
export const NEWSAPI_CATEGORY_MAP: Readonly<
  Record<NewsCategory, NewsApiCategoryTopic>
> = {
  Tech: "technology",
  Finance: "business",
  Global: "general",
  Sports: "sports",
};

export interface Article {
  id: string;
  title: string;
  description: string;
  content: string;
  imageUrl: string | null;
  source: string;
  author: string;
  publishedAt: string;
  category: NewsCategory | string;
  url: string;
  hasFullContent: boolean;
}

export interface PaginatedNewsResponse {
  articles: Article[];
  page: number;
  limit: number;
  totalResults: number;
  hasMore: boolean;
  category: NewsCategory;
  provider: AggregatedProviderLabel;
  providers?: Record<NewsProviderName, ProviderFetchMetadata>;
}

export interface GNewsRawArticle {
  title?: unknown;
  description?: unknown;
  content?: unknown;
  url?: unknown;
  image?: unknown;
  publishedAt?: unknown;
  author?: unknown;
  source?: unknown;
}

export interface NewsApiRawArticle {
  title?: unknown;
  description?: unknown;
  content?: unknown;
  url?: unknown;
  urlToImage?: unknown;
  publishedAt?: unknown;
  author?: unknown;
  source?: unknown;
}

export type TrendingWindow = "24h" | "7d";
export type TrendingCategoryFilter = NewsCategory | "all";
export type TrendingDataSource = "providers" | "providers+cache" | "cache_fallback";

export interface TrendingScoreBreakdown {
  volume: number;
  sourceDiversity: number;
  recency: number;
  temporalSpread: number;
  categoryRelevance: number;
}

export interface TrendingTopic {
  topic: string;
  normalizedKey: string;
  category: NewsCategory | "Mixed";
  articleCount: number;
  distinctSourceCount: number;
  sources: string[];
  trendScore: number;
  scoreBreakdown: TrendingScoreBreakdown;
  latestPublishedAt: string;
  representativeArticle: Article;
  relatedArticleIds: string[];
  sampleArticles: Article[];
}

export interface TrendingWindowCoverage {
  requestedWindow: TrendingWindow;
  oldestArticleAt: string | null;
  newestArticleAt: string | null;
  actualSpanHours: number;
  isPartialCoverage: boolean;
  notice: string | null;
}

export interface TrendingTopicsResponse {
  topics: TrendingTopic[];
  window: TrendingWindow;
  category: TrendingCategoryFilter;
  limit: number;
  totalTopics: number;
  articlesAnalyzed: number;
  deduplicatedArticlesCount: number;
  generatedAt: string;
  cacheHit: boolean;
  dataSource: TrendingDataSource;
  providers?: Record<NewsProviderName, ProviderFetchMetadata>;
  windowCoverage: TrendingWindowCoverage;
}

export type RecommendationSignalType =
  | "preferred_category"
  | "preferred_topic"
  | "bookmark_category"
  | "bookmark_topic"
  | "history_category"
  | "history_topic"
  | "recency"
  | "general_fallback";

export interface RecommendedArticleItem {
  article: Article;
  score: number;
  explanation: string;
  matchedSignals: RecommendationSignalType[];
}

export type RecommendationPersonalizationMode =
  | "personalized"
  | "preferences_fallback"
  | "general_fallback";

export interface PersonalizedRecommendationsResponse {
  recommendations: RecommendedArticleItem[];
  totalResults: number;
  limit: number;
  mode: RecommendationPersonalizationMode;
  excludedCount: number;
  candidatesEvaluated: number;
  generatedAt: string;
  weights: {
    explicitPreferences: number;
    bookmarkAffinity: number;
    historyAffinity: number;
    recency: number;
  };
}
