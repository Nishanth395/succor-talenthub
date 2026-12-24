from dataclasses import dataclass

from fastapi import Depends, Header
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import Settings, get_settings
from app.core.errors import ServiceError


@dataclass(frozen=True)
class VerifiedCaller:
    email: str
    issuer: str


def _verify_google_oidc_token(token: str, audience: str) -> dict[str, object]:
    request = google_requests.Request()
    claims = id_token.verify_oauth2_token(token, request, audience=audience)
    return dict(claims)


def require_service_auth(
    authorization: str | None = Header(default=None),
    settings: Settings = Depends(get_settings),
) -> VerifiedCaller:
    """Enforces Google-signed OIDC authentication for private AI endpoints."""
    if not settings.ai_service_auth_required:
        if settings.app_env in {"staging", "production"}:
            raise ServiceError(
                code="AUTH_MISCONFIGURED",
                message="Service authentication cannot be disabled in staging or production.",
                status_code=500,
            )
        return VerifiedCaller(email="local-dev@internal", issuer="local-dev-bypass")

    if not authorization or not authorization.startswith("Bearer "):
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Missing or invalid Authorization Bearer token.",
            status_code=401,
        )

    raw_token = authorization.removeprefix("Bearer ").strip()
    if not raw_token:
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Missing bearer token.",
            status_code=401,
        )

    try:
        claims = _verify_google_oidc_token(raw_token, audience=settings.ai_service_audience)
    except Exception as exc:
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Invalid or expired OIDC token.",
            status_code=401,
        ) from exc

    caller_email = str(claims.get("email", ""))
    issuer = str(claims.get("iss", ""))
    if settings.ai_allowed_invokers and caller_email not in settings.ai_allowed_invokers:
        raise ServiceError(
            code="FORBIDDEN",
            message="Caller service account is not authorized to invoke this service.",
            status_code=403,
        )

    return VerifiedCaller(email=caller_email, issuer=issuer)
