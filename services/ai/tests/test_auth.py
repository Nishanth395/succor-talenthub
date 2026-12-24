from unittest.mock import patch

from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.main import create_app

ALLOWED_SA = "talenthub-web@succor-talenthub-prod.iam.gserviceaccount.com"
AUDIENCE = "https://talenthub-ai-prod.run.app"


def _auth_settings(**overrides: object) -> Settings:
    base: dict[str, object] = {
        "app_env": "local",
        "ai_service_auth_required": True,
        "ai_service_audience": AUDIENCE,
        "ai_allowed_invokers": [ALLOWED_SA],
    }
    base.update(overrides)
    return Settings(**base)  # type: ignore[arg-type]


def _client_with_settings(settings: Settings) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: settings
    return TestClient(app)


def test_providers_endpoint_rejects_unauthenticated_requests() -> None:
    client = _client_with_settings(_auth_settings())
    response = client.get("/v1/meta/providers")

    assert response.status_code == 401
    body = response.json()
    assert body["error"]["code"] == "UNAUTHORIZED"
    assert body["error"]["requestId"].startswith("req_")


def test_empty_allowlist_fails_closed_even_when_auth_enabled() -> None:
    client = _client_with_settings(_auth_settings(ai_allowed_invokers=[]))
    response = client.get(
        "/v1/meta/providers",
        headers={"Authorization": "Bearer any-token"},
    )

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "AUTH_MISCONFIGURED"


def test_providers_endpoint_accepts_valid_authorized_service_account() -> None:
    client = _client_with_settings(_auth_settings())
    valid_claims = {
        "iss": "https://accounts.google.com",
        "aud": AUDIENCE,
        "email": ALLOWED_SA,
        "email_verified": True,
    }
    with patch("app.core.auth._verify_google_oidc_token", return_value=valid_claims):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer valid-oidc-token"},
        )

    assert response.status_code == 200
    assert response.json()["data"]["llmProvider"] == "vertex_ai"


def test_rejects_expired_or_invalid_oidc_token() -> None:
    client = _client_with_settings(_auth_settings())
    with patch("app.core.auth._verify_google_oidc_token", side_effect=ValueError("Token expired")):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer expired-token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["code"] == "UNAUTHORIZED"


def test_rejects_untrusted_issuer() -> None:
    client = _client_with_settings(_auth_settings())
    claims = {
        "iss": "https://evil.example.com",
        "aud": AUDIENCE,
        "email": ALLOWED_SA,
        "email_verified": True,
    }
    with patch("app.core.auth._verify_google_oidc_token", return_value=claims):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer bad-iss-token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Untrusted token issuer."


def test_rejects_audience_mismatch() -> None:
    client = _client_with_settings(_auth_settings())
    claims = {
        "iss": "https://accounts.google.com",
        "aud": "https://other-service.run.app",
        "email": ALLOWED_SA,
        "email_verified": True,
    }
    with patch("app.core.auth._verify_google_oidc_token", return_value=claims):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer bad-aud-token"},
        )

    assert response.status_code == 401
    assert response.json()["error"]["message"] == "Token audience mismatch."


def test_rejects_unverified_service_identity() -> None:
    client = _client_with_settings(_auth_settings())
    claims = {
        "iss": "https://accounts.google.com",
        "aud": AUDIENCE,
        "email": ALLOWED_SA,
        "email_verified": False,
    }
    with patch("app.core.auth._verify_google_oidc_token", return_value=claims):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer unverified-email-token"},
        )

    assert response.status_code == 401
    assert (
        response.json()["error"]["message"] == "Caller service identity is missing or unverified."
    )


def test_rejects_unauthorized_invoker_service_account() -> None:
    client = _client_with_settings(_auth_settings())
    claims = {
        "iss": "https://accounts.google.com",
        "aud": AUDIENCE,
        "email": "attacker@other-project.iam.gserviceaccount.com",
        "email_verified": True,
    }
    with patch("app.core.auth._verify_google_oidc_token", return_value=claims):
        response = client.get(
            "/v1/meta/providers",
            headers={"Authorization": "Bearer unauthorized-sa-token"},
        )

    assert response.status_code == 403
    assert response.json()["error"]["code"] == "FORBIDDEN"


def test_providers_endpoint_returns_metadata_when_local_auth_disabled() -> None:
    client = _client_with_settings(Settings(app_env="local", ai_service_auth_required=False))
    response = client.get("/v1/meta/providers")

    assert response.status_code == 200
    data = response.json()["data"]
    assert data["llmProvider"] == "vertex_ai"
    assert data["llmModel"] == "gemini-3.8-flash"
    assert data["embeddingConfigured"] is False
    assert data["documentProcessingEnabled"] is False


def test_auth_cannot_be_disabled_in_production_bypassing_settings_validator() -> None:
    # Even if a constructed object somehow bypasses startup validation, auth fails closed.
    unsafe = Settings.model_construct(
        app_env="production",
        ai_service_auth_required=False,
        ai_service_audience=AUDIENCE,
        ai_allowed_invokers=[ALLOWED_SA],
        gcp_region="asia-south1",
        ai_llm_provider="vertex_ai",
        ai_llm_model="gemini-3.8-flash",
        ai_llm_location="asia-south1",
        ai_embedding_provider="vertex_ai",
        ai_embedding_model=None,
        ai_embedding_dimensions=768,
        ai_embedding_location="asia-south1",
        ai_allow_document_processing=False,
    )
    client = _client_with_settings(unsafe)
    response = client.get("/v1/meta/providers")

    assert response.status_code == 500
    assert response.json()["error"]["code"] == "AUTH_MISCONFIGURED"
