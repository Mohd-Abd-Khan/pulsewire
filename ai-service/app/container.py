from __future__ import annotations

from dataclasses import dataclass

from app.config import AISettings
from app.services.embeddings import EmbeddingBackend, SentenceTransformerEmbeddingService
from app.services.gemini_client import GeminiBackend, GoogleGeminiService
from app.services.ingestion import ArticleIngestionService
from app.services.intelligence import NewsIntelligenceService
from app.services.rag_service import RagIntelligenceService
from app.services.retrieval import RetrievalService
from app.services.summarizer_service import SummarizerService
from app.services.vector_store import ChromaVectorRepository, VectorRepository


@dataclass
class AIServiceContainer:
    settings: AISettings
    embeddings: EmbeddingBackend
    vector_repo: VectorRepository
    gemini: GeminiBackend
    ingestion: ArticleIngestionService
    retrieval: RetrievalService
    intelligence: NewsIntelligenceService
    rag: RagIntelligenceService
    summarizer: SummarizerService


def build_service_container(
    settings: AISettings,
    *,
    embeddings: EmbeddingBackend | None = None,
    vector_repo: VectorRepository | None = None,
    gemini: GeminiBackend | None = None,
) -> AIServiceContainer:
    emb = embeddings or SentenceTransformerEmbeddingService(
        model_name=settings.embedding_model
    )
    repo = vector_repo or ChromaVectorRepository(
        persist_dir=settings.resolved_chroma_dir,
        collection_name=settings.chroma_collection_name,
        embedding_model=settings.embedding_model,
    )
    gem = gemini or GoogleGeminiService(
        api_key=settings.gemini_api_key,
        model_name=settings.gemini_model,
        temperature=settings.gemini_temperature,
        max_output_tokens=settings.gemini_max_output_tokens,
        timeout_seconds=settings.gemini_timeout_seconds,
        max_retries=settings.gemini_max_retries,
    )
    ingestion = ArticleIngestionService(
        embedding_service=emb,
        vector_repo=repo,
        chunk_size_chars=settings.chunk_size_chars,
        chunk_overlap_chars=settings.chunk_overlap_chars,
    )
    retrieval = RetrievalService(
        embedding_service=emb,
        vector_repo=repo,
        default_top_k=settings.rag_top_k,
        min_relevance_score=settings.rag_min_relevance_score,
        max_context_chars=settings.rag_max_context_chars,
    )
    rag = RagIntelligenceService(
        gemini=gem,
        ingestion=ingestion,
        retrieval=retrieval,
        direct_context_max_chars=settings.direct_context_max_chars,
        rag_max_context_chars=settings.rag_max_context_chars,
    )
    summarizer = SummarizerService(
        gemini=gem,
        max_context_chars=settings.rag_max_context_chars,
    )
    intelligence = NewsIntelligenceService(
        embedding_service=emb,
        vector_repo=repo,
        default_min_similarity=settings.related_min_similarity,
    )

    return AIServiceContainer(
        settings=settings,
        embeddings=emb,
        vector_repo=repo,
        gemini=gem,
        ingestion=ingestion,
        retrieval=retrieval,
        intelligence=intelligence,
        rag=rag,
        summarizer=summarizer,
    )
