import type { Article } from "../models/news.model";

export const DEFAULT_ARTICLE_CACHE_MAX_SIZE = 1000;

/**
 * Bounded in-memory LRU/FIFO cache for normalized articles,
 * matching legacy ArticleCache(max_size=1000).
 */
export class ArticleCache {
  private readonly maxSize: number;
  private readonly store = new Map<string, Article>();

  constructor(maxSize: number = DEFAULT_ARTICLE_CACHE_MAX_SIZE) {
    this.maxSize = maxSize;
  }

  put(article: Article): void {
    if (this.store.has(article.id)) {
      this.store.delete(article.id);
    }
    this.store.set(article.id, article);

    while (this.store.size > this.maxSize) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey === undefined) {
        break;
      }
      this.store.delete(oldestKey);
    }
  }

  putMany(articles: readonly Article[]): void {
    for (const article of articles) {
      this.put(article);
    }
  }

  get(articleId: string): Article | null {
    return this.store.get(articleId) ?? null;
  }

  getRecent(limit = 50): Article[] {
    if (limit <= 0) {
      return [];
    }
    const items = Array.from(this.store.values());
    if (items.length <= limit) {
      return items.reverse();
    }
    return items.slice(items.length - limit).reverse();
  }

  size(): number {
    return this.store.size;
  }

  clear(): void {
    this.store.clear();
  }
}

export const articleCache = new ArticleCache();
