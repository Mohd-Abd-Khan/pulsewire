from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

from app.utils.security import is_safe_public_http_url, strip_control_chars

SummaryLength = Literal["short", "medium", "detailed"]
NewsCategory = Literal["Tech", "Finance", "Global", "Sports"]


class ArticleInput(BaseModel):
    model_config = ConfigDict(extra="ignore")

    id: str = Field(..., min_length=1, max_length=256)
    title: str = Field(..., min_length=1, max_length=1000)
    description: str = Field(default="", max_length=5000)
    content: str = Field(default="", max_length=50000)
    imageUrl: str | None = Field(default=None, max_length=2048)
    source: str = Field(default="Unknown Source", max_length=300)
    author: str = Field(default="", max_length=300)
    publishedAt: str = Field(default="", max_length=100)
    category: str = Field(default="Global", max_length=100)
    url: str = Field(..., min_length=8, max_length=2048)
    hasFullContent: bool = Field(default=False)

    @field_validator("id", "title", "source", "category")
    @classmethod
    def sanitize_short_fields(cls, value: str) -> str:
        cleaned = strip_control_chars(value)
        if not cleaned:
            raise ValueError("Field must not be empty.")
        return cleaned

    @field_validator("url")
    @classmethod
    def validate_safe_url(cls, value: str) -> str:
        cleaned = strip_control_chars(value)
        if not is_safe_public_http_url(cleaned):
            raise ValueError("Article URL must be a safe public http:// or https:// URL.")
        return cleaned


class CitationItem(BaseModel):
    articleId: str
    title: str
    source: str
    url: str
    publishedAt: str = ""
    category: str = "Global"
    snippet: str = ""
    relevanceScore: float | None = None


class EvaluationSummary(BaseModel):
    retrievedChunks: int = 0
    uniqueArticles: int = 0
    maxSimilarity: float | None = None
    meanSimilarity: float | None = None
    groundingOverlapRatio: float = 0.0
    citationCount: int = 0
    promptInjectionDetected: bool = False
    contextChars: int = 0


class IngestArticlesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    articles: list[ArticleInput] = Field(..., min_length=1, max_length=50)
    replaceExisting: bool = Field(default=True)


class IngestArticlesResponse(BaseModel):
    indexedCount: int
    updatedCount: int
    unchangedCount: int
    skippedCount: int
    chunksWritten: int
    articleIds: list[str]
    skippedReasons: list[str] = Field(default_factory=list)


class DeleteArticleResponse(BaseModel):
    articleId: str
    deletedChunks: int
    deleted: bool


class AskArticleRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    article: ArticleInput
    question: str = Field(..., min_length=2, max_length=500)
    topK: int = Field(default=4, ge=1, le=10)

    @field_validator("question")
    @classmethod
    def sanitize_question(cls, value: str) -> str:
        cleaned = strip_control_chars(value)
        if len(cleaned) < 2:
            raise ValueError("Question must be at least 2 characters.")
        return cleaned


class AskArticleResponse(BaseModel):
    articleId: str
    question: str
    answer: str
    grounded: bool
    insufficientEvidence: bool
    mode: str
    retrievalMode: Literal["direct-context", "article-rag", "insufficient-context"]
    citations: list[CitationItem]
    hasFullContent: bool
    limitations: str | None = None
    disclaimer: str
    evaluation: EvaluationSummary


class DiscoverRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    query: str = Field(..., min_length=2, max_length=500)
    category: NewsCategory | None = Field(default=None)
    page: int = Field(default=1, ge=1, le=20)
    limit: int = Field(default=8, ge=1, le=20)
    seedArticles: list[ArticleInput] = Field(default_factory=list, max_length=50)

    @field_validator("query")
    @classmethod
    def sanitize_query(cls, value: str) -> str:
        cleaned = strip_control_chars(value)
        if len(cleaned) < 2:
            raise ValueError("Discovery query must be at least 2 characters.")
        return cleaned


class DiscoverResponse(BaseModel):
    query: str
    answer: str
    explanation: str
    interpretedCategory: str | None = None
    extractedKeywords: list[str] = Field(default_factory=list)
    searchQueryUsed: str
    articles: list[ArticleInput]
    citations: list[CitationItem]
    insufficientEvidence: bool
    totalResults: int
    provider: str
    mode: str
    evaluation: EvaluationSummary


class SummarizeRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    article: ArticleInput
    summaryLength: SummaryLength = Field(default="medium")


class SummarizeResponse(BaseModel):
    articleId: str
    bullets: list[str]
    summary: str
    summaryLength: SummaryLength
    mode: str
    isFallback: bool
    hasFullContent: bool
    limitations: str | None = None
    disclaimer: str
    citations: list[CitationItem]
    evaluation: EvaluationSummary


class HealthResponse(BaseModel):
    status: Literal["ok", "degraded"]
    service: str
    version: str
    embeddingModel: str
    geminiModel: str
    geminiConfigured: bool
    internalSecretConfigured: bool
    chromaReady: bool
    indexedChunksCount: int
    indexedArticlesCount: int
    timestamp: str


class RelatedArticlesRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    articleId: str = Field(..., min_length=1, max_length=256)
    article: ArticleInput | None = Field(default=None)
    limit: int = Field(default=5, ge=1, le=12)
    minSimilarity: float | None = Field(default=None, ge=-1.0, le=1.0)

    @field_validator("articleId")
    @classmethod
    def sanitize_article_id(cls, value: str) -> str:
        cleaned = strip_control_chars(value)
        if not cleaned or any(ch.isspace() for ch in cleaned):
            raise ValueError("Invalid articleId.")
        return cleaned


class RelatedArticleItem(BaseModel):
    article: ArticleInput
    similarityScore: float = Field(..., ge=-1.0, le=1.0)
    matchedSnippet: str = Field(default="")


class RelatedArticlesResponse(BaseModel):
    sourceArticleId: str
    sourceFound: bool = True
    relatedArticles: list[RelatedArticleItem] = Field(default_factory=list)
    totalResults: int = 0
    embeddingReused: bool = False
    minSimilarityApplied: float
