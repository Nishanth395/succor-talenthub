import pytest
from pydantic import ValidationError

from app.core.config import Settings

VALID_PROD_KWARGS = {
    "app_env": "production",
    "gcp_project_id": "succor-talenthub-prod",
    "database_url": "postgresql://talenthub_app:real-secret@10.0.0.5:5432/talenthub",
    "ai_service_auth_required": True,
    "ai_service_audience": "https://talenthub-ai-prod.run.app",
    "ai_allowed_invokers": ["talenthub-web@succor-talenthub-prod.iam.gserviceaccount.com"],
}


def test_default_settings_do_not_hardcode_embedding_model() -> None:
    settings = Settings()
    assert settings.gcp_region == "asia-south1"
    assert settings.ai_llm_provider == "vertex_ai"
    assert settings.ai_llm_model == "gemini-3.8-flash"
    assert settings.ai_embedding_model is None
    assert settings.is_embedding_configured is False
    assert settings.ai_allow_document_processing is False
    assert settings.ai_service_auth_required is True


@pytest.mark.parametrize(
    ("raw_level", "expected"),
    [("debug", "DEBUG"), ("info", "INFO"), ("Warning", "WARNING"), ("ERROR", "ERROR")],
)
def test_log_level_normalization_accepts_case_insensitive_values(
    raw_level: str, expected: str
) -> None:
    settings = Settings(log_level=raw_level)  # type: ignore[arg-type]
    assert settings.log_level == expected


def test_placeholder_embedding_model_is_treated_as_unconfigured() -> None:
    settings = Settings(ai_embedding_model="CHANGE_ME_VERIFIED_EMBEDDING_MODEL")
    assert settings.ai_embedding_model is None
    assert settings.is_embedding_configured is False


def test_explicit_embedding_model_is_accepted() -> None:
    settings = Settings(
        ai_embedding_provider="vertex_ai",
        ai_embedding_model="verified-regional-embedding-model",
        ai_embedding_dimensions=768,
    )
    assert settings.is_embedding_configured is True
    assert settings.ai_embedding_model == "verified-regional-embedding-model"


def test_invalid_database_url_raises_validation_error() -> None:
    with pytest.raises(ValidationError):
        Settings(database_url="sqlite:///local.db")
    with pytest.raises(ValidationError):
        Settings(database_url="postgresql://talenthub_app:secret@/talenthub")


def test_accepts_cloudsql_unix_socket_database_url() -> None:
    settings = Settings(
        db_target="cloudsql_dev",
        database_url=(
            "postgresql://talenthub_app:real-secret@/talenthub_dev"
            "?host=/cloudsql/succor-dev:asia-south1:succor-talenthub-dev"
        ),
    )
    assert settings.db_target == "cloudsql_dev"
    assert settings.database_url is not None
    assert "/cloudsql/" in settings.database_url


def test_cloudsql_dev_requires_non_placeholder_database_url() -> None:
    with pytest.raises(ValidationError):
        Settings(db_target="cloudsql_dev", database_url=None)
    with pytest.raises(ValidationError):
        Settings(
            db_target="cloudsql_dev",
            database_url="postgresql://talenthub_app:CHANGE_ME@127.0.0.1:5433/talenthub_dev",
        )


def test_valid_production_settings_pass() -> None:
    settings = Settings(**VALID_PROD_KWARGS)  # type: ignore[arg-type]
    assert settings.app_env == "production"
    assert settings.ai_allowed_invokers == [
        "talenthub-web@succor-talenthub-prod.iam.gserviceaccount.com"
    ]


@pytest.mark.parametrize(
    "override",
    [
        {"gcp_project_id": None},
        {"gcp_project_id": "your-gcp-project-id"},
        {"database_url": None},
        {"database_url": "postgresql://u:CHANGE_ME@10.0.0.5:5432/db"},
        {"ai_service_auth_required": False},
        {"ai_service_audience": "http://localhost:8000"},
        {"ai_service_audience": "http://talenthub-ai.run.app"},
        {"ai_allowed_invokers": []},
        {"ai_allow_document_processing": True, "ai_embedding_model": None},
    ],
)
def test_production_validation_fails_fast_on_unsafe_config(override: dict[str, object]) -> None:
    kwargs = {**VALID_PROD_KWARGS, **override}
    with pytest.raises(ValidationError):
        Settings(**kwargs)  # type: ignore[arg-type]
