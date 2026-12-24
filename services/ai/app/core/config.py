from functools import lru_cache
from typing import Literal

from pydantic import Field, field_validator
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Runtime settings for the private FastAPI AI service.

    All AI provider identifiers, model names, and embedding dimensions are
    strictly configuration-driven — never hardcoded in business logic.
    """

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
        case_sensitive=False,
    )

    app_env: Literal["local", "development", "staging", "production"] = "local"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    gcp_project_id: str | None = None
    gcp_region: str = "asia-south1"
    database_url: str | None = None

    # Service-to-service OIDC auth (fail-closed by default)
    ai_service_auth_required: bool = True
    ai_service_audience: str = "http://localhost:8000"
    ai_allowed_invokers: list[str] = Field(default_factory=list)

    # Generative LLM provider settings
    ai_llm_provider: str = "vertex_ai"
    # Proposed model; verify regional availability, billing, quotas & data residency first.
    ai_llm_model: str = "gemini-3.8-flash"
    ai_llm_location: str = "asia-south1"

    # Embedding provider settings — must be explicitly configured per environment.
    ai_embedding_provider: str = "vertex_ai"
    ai_embedding_model: str | None = None
    ai_embedding_dimensions: int = Field(default=768, ge=128, le=4096)
    ai_embedding_location: str = "asia-south1"

    # Compliance gate: stays False until regional processing & retention checks pass.
    ai_allow_document_processing: bool = False

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str | None) -> str | None:
        if value is not None and not (
            value.startswith("postgresql://") or value.startswith("postgres://")
        ):
            raise ValueError("DATABASE_URL must be a valid PostgreSQL connection string.")
        return value

    @field_validator("ai_embedding_model")
    @classmethod
    def reject_placeholder_embedding_model(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned or cleaned.upper().startswith("CHANGE_ME"):
            return None
        return cleaned

    @property
    def is_embedding_configured(self) -> bool:
        return bool(self.ai_embedding_provider and self.ai_embedding_model)


@lru_cache
def get_settings() -> Settings:
    return Settings()
