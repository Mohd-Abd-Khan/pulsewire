export type NewsCategory = "Tech" | "Finance" | "Global" | "Sports";
export type SummaryLength = "short" | "medium" | "detailed";

export interface CitationItem {
  articleId: string;
  title: string;
  source: string;
  url: string;
  publishedAt: string;
  category: string;
  snippet?: string;
  relevanceScore?: number | null;
}

export interface EvaluationSummary {
  retrievedChunks: number;
  uniqueArticles: number;
  maxSimilarity: number | null;
  meanSimilarity: number | null;
  groundingOverlapRatio: number;
  citationCount: number;
  promptInjectionDetected: boolean;
  contextChars: number;
}

export type AppView =
  | "discover"
  | "trending"
  | "for-you"
  | "bookmarks"
  | "history"
  | "login"
  | "signup"
  | "verify-email"
  | "auth-callback"
  | "profile";

export interface Article {
  id: string;
  title: string;
  description: string;
  content: string;
  imageUrl: string | null;
  source: string;
  author: string;
  publishedAt: string;
  category: string;
  url: string;
  hasFullContent?: boolean;
}

export interface PaginatedNewsResponse {
  articles: Article[];
  page: number;
  limit: number;
  totalResults: number;
  hasMore: boolean;
  category: string;
  provider: string;
}

export interface SummarizeResponse {
  articleId: string;
  bullets: string[];
  summary?: string;
  summaryLength?: SummaryLength;
  mode: string;
  isFallback?: boolean;
  hasFullContent?: boolean;
  limitations?: string | null;
  disclaimer: string;
  citations?: CitationItem[];
  evaluation?: EvaluationSummary;
}

export interface SavedBookmark {
  userId: string;
  articleId: string;
  article: Article;
  savedAt: string;
}

export interface HistoryEntry {
  userId: string;
  articleId: string;
  article: Article;
  viewedAt: string;
}

export interface ArticleChatResponse {
  articleId: string;
  question: string;
  answer: string;
  grounded?: boolean;
  insufficientEvidence?: boolean;
  mode: string;
  retrievalMode?: "direct-context" | "article-rag" | "insufficient-context";
  citations?: CitationItem[];
  hasFullContent?: boolean;
  limitations?: string | null;
  disclaimer: string;
  evaluation?: EvaluationSummary;
}

export interface DiscoverChatResponse {
  query: string;
  answer?: string;
  interpretedCategory: string | null;
  extractedKeywords: string[];
  searchQueryUsed: string;
  explanation: string;
  articles: Article[];
  citations?: CitationItem[];
  insufficientEvidence?: boolean;
  totalResults: number;
  provider: string;
  mode: string;
  evaluation?: EvaluationSummary;
}

export interface RelatedArticleItem {
  article: Article;
  similarityScore: number;
  matchedSnippet: string;
}

export interface RelatedNewsResponse {
  articleId: string;
  relatedArticles: RelatedArticleItem[];
  totalResults: number;
  minSimilarityApplied: number;
  embeddingReused: boolean;
}

export type TrendingWindow = "24h" | "7d";
export type TrendingCategoryFilter = NewsCategory | "all";

export interface TrendingScoreBreakdown {
  volume: number;
  sourceDiversity: number;
  recency: number;
  temporalSpread: number;
  categoryRelevance: number;
}

export interface TrendingTopic {
  topic: string;
  normalizedKey?: string;
  category: NewsCategory | "Mixed" | string;
  articleCount: number;
  distinctSourceCount: number;
  sources: string[];
  trendScore: number;
  scoreBreakdown?: TrendingScoreBreakdown;
  latestPublishedAt: string;
  representativeArticle?: Article | null;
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
  dataSource: "providers" | "providers+cache" | "cache_fallback" | string;
  providers?: Record<
    string,
    {
      status: string;
      count: number;
      note?: string;
    }
  >;
  windowCoverage?: TrendingWindowCoverage | null;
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

export type RecommendationPersonalizationMode =
  | "personalized"
  | "preferences_fallback"
  | "general_fallback";

export interface RecommendedArticleItem {
  article: Article;
  score: number;
  explanation: string;
  matchedSignals: RecommendationSignalType[];
}

export interface PersonalizedRecommendationsResponse {
  recommendations: RecommendedArticleItem[];
  totalResults: number;
  limit: number;
  mode: RecommendationPersonalizationMode | string;
  excludedCount: number;
  candidatesEvaluated: number;
  generatedAt: string;
  weights?: {
    explicitPreferences: number;
    bookmarkAffinity: number;
    historyAffinity: number;
    recency: number;
  };
}

export interface AiHealthResponse {
  status: "ok" | "unavailable" | "unconfigured";
  configured: boolean;
  reachable: boolean;
  detail?: string;
  timestamp: string;
}

export interface HealthResponse {
  status: string;
  service?: string;
  environment?: string;
  database: {
    status: string;
    database?: string;
    detail?: string;
  };
  newsProvider?: {
    status: string;
    provider?: string;
    detail?: string;
  };
  aiService?: {
    status: "ok" | "unavailable" | "unconfigured";
    configured?: boolean;
    reachable?: boolean;
  };
  demoUserId?: string;
  timestamp?: string;
}
