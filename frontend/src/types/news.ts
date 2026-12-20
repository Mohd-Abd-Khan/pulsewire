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
