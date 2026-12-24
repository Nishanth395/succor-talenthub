from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel


class CamelModel(BaseModel):
    """Base Pydantic schema exposing camelCase JSON aliases per api-conventions.md."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class HealthStatus(CamelModel):
    service: str
    status: str
    region: str


class ProviderStatus(CamelModel):
    llm_provider: str
    llm_model: str
    llm_location: str
    embedding_provider: str
    embedding_model: str | None
    embedding_dimensions: int
    embedding_location: str
    embedding_configured: bool
    document_processing_enabled: bool


class ResponseMeta(CamelModel):
    request_id: str


class HealthResponse(CamelModel):
    data: HealthStatus
    meta: ResponseMeta


class ProviderStatusResponse(CamelModel):
    data: ProviderStatus
    meta: ResponseMeta
