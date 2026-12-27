from pydantic import BaseModel, Field

from app.schemas.common import ResponseMeta


class ParseResumeRequest(BaseModel):
    resume_version_id: str = Field(min_length=1, max_length=128)
    raw_text: str = Field(min_length=20, max_length=120_000)


class ParsedResumeProfile(BaseModel):
    """Assistive structured resume extraction — always requires human review."""

    full_name: str | None = None
    primary_email: str | None = None
    phone_e164: str | None = None
    location_city: str | None = None
    location_country: str | None = None
    current_title: str | None = None
    current_company: str | None = None
    total_experience_years: float | None = Field(default=None, ge=0, le=60)
    summary: str | None = None
    skills: list[str] = Field(default_factory=list, max_length=100)


class ParseResumeResult(BaseModel):
    resume_version_id: str
    provider: str
    model: str
    content_hash: str
    requires_human_review: bool = True
    profile: ParsedResumeProfile


class ParseResumeResponse(BaseModel):
    data: ParseResumeResult
    meta: ResponseMeta


class EmbedTextsRequest(BaseModel):
    texts: list[str] = Field(min_length=1, max_length=32)


class EmbedTextsResult(BaseModel):
    provider: str
    model: str
    dimensions: int
    embeddings: list[list[float]]


class EmbedTextsResponse(BaseModel):
    data: EmbedTextsResult
    meta: ResponseMeta


class MatchExplanationRequest(BaseModel):
    """PII-minimized request for assistive explanation of a deterministic match score."""

    job_title: str = Field(min_length=2, max_length=160)
    job_summary: str = Field(default="", max_length=4000)
    candidate_title: str | None = Field(default=None, max_length=160)
    candidate_experience_years: float | None = Field(default=None, ge=0, le=60)
    overall_score: float | None = Field(default=None, ge=0, le=100)
    matched_required_skills: list[str] = Field(default_factory=list, max_length=40)
    missing_required_skills: list[str] = Field(default_factory=list, max_length=40)
    matched_preferred_skills: list[str] = Field(default_factory=list, max_length=40)
    unknown_dimensions: list[str] = Field(default_factory=list, max_length=10)


class MatchExplanationContent(BaseModel):
    summary: str = Field(max_length=1200)
    facts_observed: list[str] = Field(default_factory=list, max_length=12)
    inferred_notes: list[str] = Field(default_factory=list, max_length=12)
    unknowns_to_verify: list[str] = Field(default_factory=list, max_length=12)


class MatchExplanationResult(BaseModel):
    provider: str
    model: str
    requires_human_review: bool = True
    explanation: MatchExplanationContent


class MatchExplanationResponse(BaseModel):
    data: MatchExplanationResult
    meta: ResponseMeta
