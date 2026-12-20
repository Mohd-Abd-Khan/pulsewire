import type { Article } from "./news.model";

export const BOOKMARKS_COLLECTION = "bookmarks";
export const READING_HISTORY_COLLECTION = "reading_history";

export interface SavedArticleRecord {
  userId: string;
  articleId: string;
  article: Article;
  savedAt: string;
}

export interface HistoryRecord {
  userId: string;
  articleId: string;
  article: Article;
  viewedAt: string;
}
