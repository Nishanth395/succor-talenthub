from fastapi.testclient import TestClient

from app.main import create_app


def test_healthz_returns_ok_with_request_id() -> None:
    client = TestClient(create_app())
    response = client.get("/healthz", headers={"X-Request-Id": "req_health_01"})

    assert response.status_code == 200
    assert response.headers["x-request-id"] == "req_health_01"
    body = response.json()
    assert body["data"]["service"] == "talenthub-ai"
    assert body["data"]["status"] == "healthy"
    assert body["data"]["region"] == "asia-south1"
    assert body["meta"]["requestId"] == "req_health_01"


def test_healthz_replaces_invalid_request_id() -> None:
    client = TestClient(create_app())
    response = client.get("/healthz", headers={"X-Request-Id": "bad value with spaces"})

    assert response.status_code == 200
    assert response.headers["x-request-id"].startswith("req_")
