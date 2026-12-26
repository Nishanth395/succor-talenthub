from app.core.config import Settings
from app.core.errors import ServiceError
from app.services.providers.base import EmbeddingProvider, LLMProvider
from app.services.providers.vertex import VertexEmbeddingProvider, VertexLLMProvider


def build_llm_provider(settings: Settings) -> LLMProvider:
    if settings.ai_llm_provider == "vertex_ai":
        return VertexLLMProvider(
            model=settings.ai_llm_model,
            location=settings.ai_llm_location,
            allow_document_processing=settings.ai_allow_document_processing,
            project_id=settings.gcp_project_id,
        )
    raise ServiceError(
        code="UNSUPPORTED_AI_PROVIDER",
        message=f"Unsupported AI_LLM_PROVIDER: {settings.ai_llm_provider}",
        status_code=500,
    )


def build_embedding_provider(settings: Settings) -> EmbeddingProvider:
    if settings.ai_embedding_provider == "vertex_ai":
        return VertexEmbeddingProvider(
            model=settings.ai_embedding_model,
            location=settings.ai_embedding_location,
            dimensions=settings.ai_embedding_dimensions,
            allow_document_processing=settings.ai_allow_document_processing,
            project_id=settings.gcp_project_id,
        )
    raise ServiceError(
        code="UNSUPPORTED_AI_PROVIDER",
        message=f"Unsupported AI_EMBEDDING_PROVIDER: {settings.ai_embedding_provider}",
        status_code=500,
    )
