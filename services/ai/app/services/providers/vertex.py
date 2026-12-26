import json
from typing import Any

from app.core.errors import ServiceError
from app.services.providers.base import EmbeddingProvider, LLMProvider, ProviderMetadata


def _load_genai_client(*, project_id: str | None, location: str) -> Any:
    try:
        from google import genai
    except ImportError as exc:
        raise ServiceError(
            code="VERTEX_SDK_MISSING",
            message=(
                "Optional google-genai package is not installed. "
                "Install with `pip install 'succor-talenthub-ai[vertex]'`."
            ),
            status_code=503,
        ) from exc
    if not project_id:
        raise ServiceError(
            code="AI_PROVIDER_MISCONFIGURED",
            message="GCP_PROJECT_ID must be configured for Vertex AI calls.",
            status_code=500,
        )
    return genai.Client(vertexai=True, project=project_id, location=location)


class VertexLLMProvider(LLMProvider):
    """Vertex AI LLM adapter enforcing the regional compliance gate.

    Candidate document text is never transmitted unless
    `AI_ALLOW_DOCUMENT_PROCESSING=true` has been explicitly enabled.
    """

    def __init__(
        self,
        *,
        model: str,
        location: str,
        allow_document_processing: bool,
        project_id: str | None = None,
    ) -> None:
        if not model.strip():
            raise ServiceError(
                code="AI_PROVIDER_MISCONFIGURED",
                message="AI_LLM_MODEL must be explicitly configured.",
                status_code=500,
            )
        self._metadata = ProviderMetadata(provider="vertex_ai", model=model, location=location)
        self._allow_document_processing = allow_document_processing
        self._project_id = project_id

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

        client = _load_genai_client(
            project_id=self._project_id,
            location=self._metadata.location,
        )
        try:
            response = client.models.generate_content(
                model=self._metadata.model,
                contents=prompt,
                config={"response_mime_type": "application/json", "temperature": 0.1},
            )
            raw_text = getattr(response, "text", None) or "{}"
            parsed: object = json.loads(raw_text)
            if not isinstance(parsed, dict):
                raise ServiceError(
                    code="AI_INVALID_RESPONSE",
                    message=f"Expected JSON object from LLM for {schema_name}.",
                    status_code=502,
                )
            return {str(k): v for k, v in parsed.items()}
        except ServiceError:
            raise
        except Exception as exc:
            raise ServiceError(
                code="AI_UPSTREAM_ERROR",
                message="Vertex AI structured generation failed.",
                status_code=503,
            ) from exc


class VertexEmbeddingProvider(EmbeddingProvider):
    """Vertex AI Embedding adapter enforcing explicit config & compliance gate.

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
        project_id: str | None = None,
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
        self._project_id = project_id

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

        if not texts:
            return []

        client = _load_genai_client(
            project_id=self._project_id,
            location=self._metadata.location,
        )
        try:
            response = client.models.embed_content(
                model=self._metadata.model,
                contents=texts,
                config={"output_dimensionality": self._metadata.dimensions},
            )
            vectors: list[list[float]] = []
            for item in getattr(response, "embeddings", []) or []:
                values = [float(v) for v in (getattr(item, "values", []) or [])]
                if self._metadata.dimensions and len(values) != self._metadata.dimensions:
                    raise ServiceError(
                        code="EMBEDDING_DIMENSION_MISMATCH",
                        message=(
                            f"Expected {self._metadata.dimensions} dimensions, "
                            f"received {len(values)}."
                        ),
                        status_code=502,
                    )
                vectors.append(values)
            if len(vectors) != len(texts):
                raise ServiceError(
                    code="AI_INVALID_RESPONSE",
                    message="Embedding count did not match input text count.",
                    status_code=502,
                )
            return vectors
        except ServiceError:
            raise
        except Exception as exc:
            raise ServiceError(
                code="AI_UPSTREAM_ERROR",
                message="Vertex AI embedding generation failed.",
                status_code=503,
            ) from exc
