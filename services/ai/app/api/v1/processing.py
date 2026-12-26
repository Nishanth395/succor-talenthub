from typing import Annotated

from fastapi import APIRouter, Depends, Request

from app.core.auth import VerifiedCaller, require_service_auth
from app.core.config import Settings, get_settings
from app.core.errors import ServiceError
from app.schemas.ai import (
    EmbedTextsRequest,
    EmbedTextsResponse,
    EmbedTextsResult,
    ParsedResumeProfile,
    ParseResumeRequest,
    ParseResumeResponse,
    ParseResumeResult,
)
from app.schemas.common import ResponseMeta
from app.services.providers.factory import build_embedding_provider, build_llm_provider
from app.services.text_extraction import (
    build_resume_parse_prompt,
    compute_content_hash,
    sanitize_resume_text,
)

processing_router = APIRouter(prefix="/v1", tags=["processing"])


@processing_router.post("/parse/resume", response_model=ParseResumeResponse)
async def parse_resume(
    request: Request,
    payload: ParseResumeRequest,
    _caller: Annotated[VerifiedCaller, Depends(require_service_auth)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> ParseResumeResponse:
    """Extracts structured candidate suggestions from sanitized resume text.

    Always sets `requires_human_review=True` and fails closed when
    `AI_ALLOW_DOCUMENT_PROCESSING` is False.
    """
    request_id = getattr(request.state, "request_id", "req_unknown")
    sanitized = sanitize_resume_text(payload.raw_text)
    if len(sanitized) < 20:
        raise ServiceError(
            code="EMPTY_RESUME_TEXT",
            message="Resume text is too short after sanitization.",
            status_code=422,
        )

    llm = build_llm_provider(settings)
    raw_profile = await llm.generate_structured_json(
        prompt=build_resume_parse_prompt(sanitized),
        schema_name="ParsedResumeProfile",
    )
    profile = ParsedResumeProfile.model_validate(raw_profile)

    return ParseResumeResponse(
        data=ParseResumeResult(
            resume_version_id=payload.resume_version_id,
            provider=llm.metadata.provider,
            model=llm.metadata.model,
            content_hash=compute_content_hash(sanitized),
            requires_human_review=True,
            profile=profile,
        ),
        meta=ResponseMeta(request_id=request_id),
    )


@processing_router.post("/embeddings", response_model=EmbedTextsResponse)
async def embed_texts(
    request: Request,
    payload: EmbedTextsRequest,
    _caller: Annotated[VerifiedCaller, Depends(require_service_auth)],
    settings: Annotated[Settings, Depends(get_settings)],
) -> EmbedTextsResponse:
    """Generates configurable-dimension embeddings for semantic search."""
    request_id = getattr(request.state, "request_id", "req_unknown")
    sanitized_texts = [sanitize_resume_text(t, max_chars=20_000) for t in payload.texts]
    if any(not t for t in sanitized_texts):
        raise ServiceError(
            code="EMPTY_TEXT_INPUT",
            message="Input texts must not be empty.",
            status_code=422,
        )

    provider = build_embedding_provider(settings)
    vectors = await provider.embed_texts(sanitized_texts)
    dimensions = provider.metadata.dimensions or (len(vectors[0]) if vectors else 0)

    return EmbedTextsResponse(
        data=EmbedTextsResult(
            provider=provider.metadata.provider,
            model=provider.metadata.model,
            dimensions=dimensions,
            embeddings=vectors,
        ),
        meta=ResponseMeta(request_id=request_id),
    )
