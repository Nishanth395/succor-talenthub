from unittest.mock import AsyncMock, patch

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app
from app.services.providers.base import EmbeddingProvider, LLMProvider, ProviderMetadata


class _StubLLM(LLMProvider):
    @property
    def metadata(self) -> ProviderMetadata:
        return ProviderMetadata(provider="vertex_ai", model="stub-llm", location="asia-south1")

    async def generate_structured_json(self, *, prompt: str, schema_name: str) -> dict[str, object]:
        assert "<resume_text>" in prompt
        assert schema_name == "ParsedResumeProfile"
        return {
            "full_name": "Priya Nair",
            "primary_email": "priya@example.com",
            "current_title": "Staff Engineer",
            "total_experience_years": 8.0,
            "skills": ["Python", "FastAPI", "PostgreSQL"],
        }


class _StubEmbedder(EmbeddingProvider):
    @property
    def metadata(self) -> ProviderMetadata:
        return ProviderMetadata(
            provider="vertex_ai",
            model="stub-embed",
            location="asia-south1",
            dimensions=4,
        )

    async def embed_texts(self, texts: list[str]) -> list[list[float]]:
        return [[0.1, 0.2, 0.3, 0.4] for _ in texts]


def _make_client(settings: Settings) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    return TestClient(app)


def test_parse_resume_rejects_unauthenticated_when_auth_enabled() -> None:
    settings = Settings(
        app_env="local",
        ai_service_auth_required=True,
        ai_allowed_invokers=["talenthub-web@succor-talenthub.iam.gserviceaccount.com"],
    )
    client = _make_client(settings)
    res = client.post(
        "/v1/parse/resume",
        json={"resume_version_id": "rv-1", "raw_text": "Experienced Python engineer with 8 years."},
    )
    assert res.status_code == 401


def test_parse_resume_fails_closed_when_compliance_gate_disabled() -> None:
    settings = Settings(
        app_env="local",
        ai_service_auth_required=False,
        ai_allow_document_processing=False,
    )
    client = _make_client(settings)
    res = client.post(
        "/v1/parse/resume",
        json={
            "resume_version_id": "rv-1",
            "raw_text": "Experienced Python engineer with 8 years building cloud platforms.",
        },
    )
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "DOCUMENT_PROCESSING_DISABLED"


def test_parse_resume_returns_human_review_required_with_stub_provider() -> None:
    settings = Settings(
        app_env="local",
        ai_service_auth_required=False,
        ai_allow_document_processing=True,
    )
    client = _make_client(settings)
    with patch("app.api.v1.processing.build_llm_provider", return_value=_StubLLM()):
        res = client.post(
            "/v1/parse/resume",
            json={
                "resume_version_id": "rv-1",
                "raw_text": "Priya Nair - Staff Engineer with 8 years in Python, FastAPI, PG.",
            },
        )
    assert res.status_code == 200
    data = res.json()["data"]
    assert data["requires_human_review"] is True
    assert data["profile"]["full_name"] == "Priya Nair"
    assert data["profile"]["skills"] == ["Python", "FastAPI", "PostgreSQL"]
    assert len(data["content_hash"]) == 64


def test_embeddings_requires_configured_model() -> None:
    settings = Settings(
        app_env="local",
        ai_service_auth_required=False,
        ai_embedding_model=None,
        ai_allow_document_processing=False,
    )
    client = _make_client(settings)
    res = client.post("/v1/embeddings", json={"texts": ["Senior FastAPI engineer"]})
    assert res.status_code == 503
    assert res.json()["error"]["code"] == "EMBEDDING_MODEL_NOT_CONFIGURED"


def test_embeddings_returns_vectors_with_stub_provider() -> None:
    settings = Settings(
        app_env="local",
        ai_service_auth_required=False,
        ai_embedding_model="stub-embed",
        ai_allow_document_processing=True,
    )
    client = _make_client(settings)
    stub = _StubEmbedder()
    with patch("app.api.v1.processing.build_embedding_provider", return_value=stub):
        res = client.post(
            "/v1/embeddings",
            json={"texts": ["Senior FastAPI engineer", "Staff Next.js engineer"]},
        )
    assert res.status_code == 200
    body = res.json()["data"]
    assert body["dimensions"] == 4
    assert len(body["embeddings"]) == 2
    assert AsyncMock() is not None
