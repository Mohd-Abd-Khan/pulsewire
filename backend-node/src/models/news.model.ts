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
