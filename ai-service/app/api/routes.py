from __future__ import annotations

from datetime import datetime, timezone
from typing import Literal, cast

from fastapi import APIRouter, Depends, HTTPException, Request, status

from app.container import AIServiceContainer
from app.schemas import (
    ArticleInput,
    AskArticleRequest,
    AskArticleResponse,
    DeleteArticleResponse,
    DiscoverRequest,
    DiscoverResponse,
    HealthResponse,
    IngestArticlesRequest,
    IngestArticlesResponse,
    RelatedArticlesRequest,
    RelatedArticlesResponse,
    SummarizeRequest,
    SummarizeResponse,
)
from app.services.gemini_client import (
    GeminiConfigError,
    GeminiRateLimitError,
    GeminiTimeoutError,
    GeminiUnavailableError,
)
from app.services.intelligence import IntelligenceUnavailableError
from app.utils.security import verify_internal_secret

router = APIRouter()


def get_container(request: Request) -> AIServiceContainer:
    return cast(AIServiceContainer, request.app.state.container)


def _map_gemini_error(exc: Exception) -> HTTPException:
    if isinstance(exc, GeminiConfigError):
        return HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Gemini AI is not configured on the AI service.",
        )
    if isinstance(exc, GeminiRateLimitError):
        return HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail="AI provider rate limit exceeded. Please try again shortly.",
        )
    if isinstance(exc, GeminiTimeoutError):
        return HTTPException(
            status_code=status.HTTP_504_GATEWAY_TIMEOUT,
            detail="AI generation timed out. Please retry.",
        )
    if isinstance(exc, GeminiUnavailableError):
        return HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="AI provider returned an invalid or unavailable response.",
        )
    return HTTPException(
        status_code=status.HTTP_500_INTERNAL_SERVER_ERROR,
        detail="Unexpected AI processing error.",
    )


@router.get("/health", response_model=HealthResponse, tags=["health"])
async def health(container: AIServiceContainer = Depends(get_container)) -> HealthResponse:
    chroma_ready, chunk_count, article_count = container.vector_repo.stats()
    status_label: Literal["ok", "degraded"] = "ok" if chroma_ready else "degraded"
    return HealthResponse(
        status=status_label,
        service="pulsewire-ai-service",
        version="1.0.0",
        embeddingModel=container.embeddings.model_name,
        geminiModel=container.gemini.model_name,
        geminiConfigured=container.gemini.is_configured,
        internalSecretConfigured=container.settings.has_internal_secret,
        chromaReady=chroma_ready,
        indexedChunksCount=chunk_count,
        indexedArticlesCount=article_count,
        timestamp=datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    )


@router.post(
    "/internal/articles/ingest",
    response_model=IngestArticlesResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-rag"],
)
async def ingest_articles(
    payload: IngestArticlesRequest,
    container: AIServiceContainer = Depends(get_container),
) -> IngestArticlesResponse:
    if len(payload.articles) > container.settings.max_ingest_batch_size:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Batch size exceeds maximum limit of {container.settings.max_ingest_batch_size}.",
        )
    return container.ingestion.ingest_articles(
        payload.articles,
        replace_existing=payload.replaceExisting,
    )


@router.get(
    "/internal/articles/{article_id}",
    response_model=ArticleInput,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-rag"],
)
async def get_indexed_article(
    article_id: str,
    container: AIServiceContainer = Depends(get_container),
) -> ArticleInput:
    trimmed = article_id.strip()
    if not trimmed or len(trimmed) > 256:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid articleId parameter.",
        )
    article = container.ingestion.get_article(trimmed)
    if article is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Indexed article metadata not found.",
        )
    return article


@router.delete(
    "/internal/articles/{article_id}",
    response_model=DeleteArticleResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-rag"],
)
async def delete_article(
    article_id: str,
    container: AIServiceContainer = Depends(get_container),
) -> DeleteArticleResponse:
    trimmed = article_id.strip()
    if not trimmed or len(trimmed) > 256:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid articleId parameter.",
        )
    return container.ingestion.delete_article(trimmed)


@router.post(
    "/internal/ai/ask-article",
    response_model=AskArticleResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-ai"],
)
async def ask_article(
    payload: AskArticleRequest,
    container: AIServiceContainer = Depends(get_container),
) -> AskArticleResponse:
    try:
        return await container.rag.ask_article(payload)
    except (
        GeminiConfigError,
        GeminiRateLimitError,
        GeminiTimeoutError,
        GeminiUnavailableError,
    ) as exc:
        raise _map_gemini_error(exc) from exc


@router.post(
    "/internal/ai/discover",
    response_model=DiscoverResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-ai"],
)
async def discover_news(
    payload: DiscoverRequest,
    container: AIServiceContainer = Depends(get_container),
) -> DiscoverResponse:
    try:
        return await container.rag.discover_news(payload)
    except (
        GeminiConfigError,
        GeminiRateLimitError,
        GeminiTimeoutError,
        GeminiUnavailableError,
    ) as exc:
        raise _map_gemini_error(exc) from exc


@router.post(
    "/internal/ai/summarize",
    response_model=SummarizeResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-ai"],
)
async def summarize_article(
    payload: SummarizeRequest,
    container: AIServiceContainer = Depends(get_container),
) -> SummarizeResponse:
    return await container.summarizer.summarize(payload)


@router.post(
    "/internal/intelligence/related",
    response_model=RelatedArticlesResponse,
    dependencies=[Depends(verify_internal_secret)],
    tags=["internal-intelligence"],
)
async def find_related_articles(
    payload: RelatedArticlesRequest,
    container: AIServiceContainer = Depends(get_container),
) -> RelatedArticlesResponse:
    try:
        return container.intelligence.find_related_articles(payload)
    except IntelligenceUnavailableError as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Semantic similarity service is temporarily unavailable.",
        ) from exc
