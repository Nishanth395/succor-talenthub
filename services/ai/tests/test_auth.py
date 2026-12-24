from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app


def test_providers_endpoint_rejects_unauthenticated_requests() -> None:
    app = create_app()
    client = TestClient(app)
    response = client.get("/v1/meta/providers")

    assert response.status_code == 401
    body = response.json()
    assert body["error"]["code"] == "UNAUTHORIZED"
    assert body["error"]["requestId"].startswith("req_")


def test_providers_endpoint_returns_metadata_when_local_auth_disabled() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        app_env="local",
        ai_service_auth_required=False,
    )
    client = TestClient(app)
    response = client.get("/v1/meta/providers")

    assert response.status_code == 200
    data = response.json()["data"]
    assert data["llmProvider"] == "vertex_ai"
    assert data["llmModel"] == "gemini-3.8-flash"
    assert data["embeddingConfigured"] is False
    assert data["documentProcessingEnabled"] is False


def test_auth_cannot_be_disabled_in_production() -> None:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: Settings(
        app_env="production",
        ai_service_auth_required=False,
    )
    client = TestClient(app)
    response = client.get("/v1/meta/providers")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "AUTH_MISCONFIGURED"
