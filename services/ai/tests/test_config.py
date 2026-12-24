import pytest
from pydantic import ValidationError

from app.core.config import Settings


def test_default_settings_do_not_hardcode_embedding_model() -> None:
    settings = Settings()
    assert settings.gcp_region == "asia-south1"
    assert settings.ai_llm_provider == "vertex_ai"
    assert settings.ai_llm_model == "gemini-3.8-flash"
    assert settings.ai_embedding_model is None
    assert settings.is_embedding_configured is False
    assert settings.ai_allow_document_processing is False
    assert settings.ai_service_auth_required is True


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
