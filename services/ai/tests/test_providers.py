import asyncio

import pytest

from app.core.config import Settings
from app.core.errors import ServiceError
from app.core.logging import redact_sensitive
from app.services.providers.factory import build_embedding_provider, build_llm_provider


def test_embedding_provider_fails_fast_when_model_missing() -> None:
    settings = Settings(ai_embedding_model=None)
    with pytest.raises(ServiceError) as exc_info:
        build_embedding_provider(settings)
    assert exc_info.value.code == "EMBEDDING_MODEL_NOT_CONFIGURED"


def test_llm_provider_blocks_processing_when_compliance_gate_closed() -> None:
    settings = Settings(ai_allow_document_processing=False)
    provider = build_llm_provider(settings)
    with pytest.raises(ServiceError) as exc_info:
        asyncio.run(provider.generate_structured_json(prompt="test", schema_name="Resume"))
    assert exc_info.value.code == "DOCUMENT_PROCESSING_DISABLED"


def test_log_redaction_masks_sensitive_keys() -> None:
    sample = {
        "authorization": "Bearer abc",
        "nested": {"api_key": "secret", "resume_text": "private", "ok": "yes"},
    }
    assert redact_sensitive(sample) == {
        "authorization": "[REDACTED]",
        "nested": {"api_key": "[REDACTED]", "resume_text": "[REDACTED]", "ok": "yes"},
    }
