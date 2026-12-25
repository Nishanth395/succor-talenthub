from functools import lru_cache
from typing import Literal
from urllib.parse import parse_qs, urlparse

from pydantic import Field, field_validator, model_validator
from pydantic_settings import BaseSettings, SettingsConfigDict

_PLACEHOLDER_MARKERS = ("CHANGE_ME", "YOUR-GCP-PROJECT-ID", "LOCAL_DEV_ONLY")
_LOCAL_HOSTS = {"localhost", "127.0.0.1", "0.0.0.0", "::1"}  # noqa: S104 (denylist, not socket bind)


def _contains_placeholder(value: str) -> bool:
    upper = value.upper()
    return any(marker in upper for marker in _PLACEHOLDER_MARKERS)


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
    db_target: Literal["local", "cloudsql_dev", "staging", "production"] = "local"
    log_level: Literal["DEBUG", "INFO", "WARNING", "ERROR"] = "INFO"

    gcp_project_id: str | None = None
    gcp_region: str = "asia-south1"
    cloud_sql_instance_connection_name: str | None = None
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

    @field_validator("log_level", mode="before")
    @classmethod
    def normalize_log_level(cls, value: object) -> object:
        if isinstance(value, str):
            return value.strip().upper()
        return value

    @field_validator("database_url")
    @classmethod
    def validate_database_url(cls, value: str | None) -> str | None:
        if value is not None:
            cleaned = value.strip()
            parsed = urlparse(cleaned)
            if parsed.scheme not in {"postgresql", "postgres"}:
                raise ValueError("DATABASE_URL must be a valid PostgreSQL connection string.")
            query_hosts = parse_qs(parsed.query).get("host", [])
            is_cloudsql_socket = any(h.startswith("/cloudsql/") for h in query_hosts)
            if not parsed.hostname and not is_cloudsql_socket:
                raise ValueError(
                    "DATABASE_URL must include a hostname or a '/cloudsql/...' Unix socket host."
                )
            return cleaned
        return None

    @field_validator("ai_service_audience")
    @classmethod
    def validate_audience_url(cls, value: str) -> str:
        parsed = urlparse(value.strip())
        if parsed.scheme not in {"http", "https"} or not parsed.hostname:
            raise ValueError("AI_SERVICE_AUDIENCE must be a valid http(s) URL.")
        return value.strip()

    @field_validator("ai_allowed_invokers")
    @classmethod
    def normalize_invokers(cls, value: list[str]) -> list[str]:
        return [entry.strip().lower() for entry in value if entry and entry.strip()]

    @field_validator("ai_embedding_model")
    @classmethod
    def reject_placeholder_embedding_model(cls, value: str | None) -> str | None:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned or _contains_placeholder(cleaned):
            return None
        return cleaned

    @model_validator(mode="after")
    def validate_deployed_environment(self) -> "Settings":
        errors: list[str] = []

        if self.db_target == "cloudsql_dev" and (
            not self.database_url or _contains_placeholder(self.database_url)
        ):
            errors.append(
                "DATABASE_URL must be set without placeholders when DB_TARGET is cloudsql_dev."
            )

        if self.app_env not in {"staging", "production"}:
            if errors:
                raise ValueError(f"Invalid {self.db_target} configuration: " + "; ".join(errors))
            return self

        if not self.gcp_project_id or _contains_placeholder(self.gcp_project_id):
            errors.append("GCP_PROJECT_ID must be set to a valid project ID.")

        if not self.database_url or _contains_placeholder(self.database_url):
            errors.append("DATABASE_URL must be set without placeholder values.")

        if not self.ai_service_auth_required:
            errors.append("AI_SERVICE_AUTH_REQUIRED must be true in staging/production.")

        parsed_aud = urlparse(self.ai_service_audience)
        if parsed_aud.scheme != "https" or (parsed_aud.hostname or "").lower() in _LOCAL_HOSTS:
            errors.append("AI_SERVICE_AUDIENCE must be a non-localhost HTTPS URL.")

        if not self.ai_allowed_invokers:
            errors.append(
                "AI_ALLOWED_INVOKERS must explicitly list authorized service account emails."
            )

        if self.ai_allow_document_processing and not self.is_embedding_configured:
            errors.append(
                "AI_EMBEDDING_MODEL must be configured when AI_ALLOW_DOCUMENT_PROCESSING is true."
            )

        if errors:
            raise ValueError(f"Invalid {self.app_env} configuration: " + "; ".join(errors))
        return self

    @property
    def is_embedding_configured(self) -> bool:
        return bool(self.ai_embedding_provider and self.ai_embedding_model)


@lru_cache
def get_settings() -> Settings:
    return Settings()
