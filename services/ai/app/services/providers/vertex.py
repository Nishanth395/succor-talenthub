from app.core.errors import ServiceError
from app.services.providers.base import EmbeddingProvider, LLMProvider, ProviderMetadata


class VertexLLMProvider(LLMProvider):
    """Vertex AI LLM adapter skeleton (implemented in Phase 4).

    Enforces explicit regional configuration and the document-processing
    compliance gate before sending candidate data to Vertex AI.
    """

    def __init__(
        self,
        *,
        model: str,
        location: str,
        allow_document_processing: bool,
    ) -> None:
        if not model.strip():
            raise ServiceError(
                code="AI_PROVIDER_MISCONFIGURED",
                message="AI_LLM_MODEL must be explicitly configured.",
                status_code=500,
            )
        self._metadata = ProviderMetadata(provider="vertex_ai", model=model, location=location)
        self._allow_document_processing = allow_document_processing

    @property
    def metadata(self) -> ProviderMetadata:
        return self._metadata

    async def generate_structured_json(self, *, prompt: str, schema_name: str) -> dict[str, object]:
        if not self._allow_document_processing:
            raise ServiceError(
                code="DOCUMENT_PROCESSING_DISABLED",
                message=(
                    "Document processing is disabled until regional availability, billing, "
                    "quotas, and data-residency requirements are verified."
                ),
                status_code=503,
            )
        raise ServiceError(
            code="NOT_IMPLEMENTED",
            message="Vertex AI structured extraction is scheduled for Phase 4.",
            status_code=501,
        )


class VertexEmbeddingProvider(EmbeddingProvider):
    """Vertex AI Embedding adapter skeleton (implemented in Phase 4).

    No embedding model identifier is hardcoded. Both model and dimensions must
    be supplied explicitly through environment configuration.
    """

    def __init__(
        self,
        *,
        model: str | None,
        location: str,
        dimensions: int,
        allow_document_processing: bool,
    ) -> None:
        if not model or not model.strip():
            raise ServiceError(
                code="EMBEDDING_MODEL_NOT_CONFIGURED",
                message=(
                    "AI_EMBEDDING_MODEL must be explicitly configured after verifying regional "
                    "availability, processing, and retention requirements."
                ),
                status_code=503,
            )
        self._metadata = ProviderMetadata(
            provider="vertex_ai",
            model=model.strip(),
            location=location,
            dimensions=dimensions,
        )
        self._allow_document_processing = allow_document_processing

    @property
    def metadata(self) -> ProviderMetadata:
        return self._metadata

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        if not self._allow_document_processing:
            raise ServiceError(
                code="DOCUMENT_PROCESSING_DISABLED",
                message=(
                    "Embedding generation is disabled until regional processing and retention "
                    "requirements are verified."
                ),
                status_code=503,
            )
        raise ServiceError(
            code="NOT_IMPLEMENTED",
            message="Vertex AI embedding generation is scheduled for Phase 4.",
            status_code=501,
        )
