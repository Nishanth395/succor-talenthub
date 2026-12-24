from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import VerifiedCaller, require_service_auth
from app.core.config import Settings, get_settings
from app.schemas.common import (
    HealthResponse,
    HealthStatus,
    ProviderStatus,
    ProviderStatusResponse,
    ResponseMeta,
)

health_router = APIRouter(tags=["health"])
meta_router = APIRouter(prefix="/v1/meta", tags=["metadata"])


@health_router.get("/healthz", response_model=HealthResponse)
async def healthz(
    request: Request,
    settings: Annotated[Settings, Depends(get_settings)],
) -> HealthResponse:
    """Liveness probe for Cloud Run."""
    request_id = getattr(request.state, "request_id", "req_unknown")
    return HealthResponse(
        data=HealthStatus(
            service="talenthub-ai",
            status="healthy",
            region=settings.gcp_region,
        ),
        meta=ResponseMeta(request_id=request_id),
    )


@meta_router.get("/providers", response_model=ProviderStatusResponse)
async def provider_status(
    request: Request,
    _caller: Annotated[VerifiedCaller, Depends(require_service_auth)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ProviderStatusResponse:
    """Protected diagnostic endpoint exposing configured AI provider metadata (no secrets)."""
    request_id = getattr(request.state, "request_id", "req_unknown")
    return ProviderStatusResponse(
        data=ProviderStatus(
            llm_provider=settings.ai_llm_provider,
            llm_model=settings.ai_llm_model,
            llm_location=settings.ai_llm_location,
            embedding_provider=settings.ai_embedding_provider,
            embedding_model=settings.ai_embedding_model,
            embedding_dimensions=settings.ai_embedding_dimensions,
            embedding_location=settings.ai_embedding_location,
            embedding_configured=settings.is_embedding_configured,
            document_processing_enabled=settings.ai_allow_document_processing,
        ),
        meta=ResponseMeta(request_id=request_id),
    )
