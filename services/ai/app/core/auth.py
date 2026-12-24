from dataclasses import dataclass
from typing import Annotated

from fastapi import Depends, Header
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token

from app.core.config import Settings, get_settings
from app.core.errors import ServiceError

# Trusted issuers for Google-signed Cloud Run / Cloud Tasks OIDC identity tokens.
_TRUSTED_GOOGLE_ISSUERS = frozenset({"https://accounts.google.com", "accounts.google.com"})

# Reused HTTP session/request adapter for certificate fetching and caching.
_GOOGLE_AUTH_REQUEST = google_requests.Request()


@dataclass(frozen=True)
class VerifiedCaller:
    email: str
    issuer: str


def _verify_google_oidc_token(token: str, audience: str) -> dict[str, object]:
    claims = id_token.verify_oauth2_token(  # type: ignore[no-untyped-call]
        token,
        _GOOGLE_AUTH_REQUEST,
        audience=audience,
    )
    return dict(claims)


def require_service_auth(
    settings: Annotated[Settings, Depends(get_settings)],
    authorization: Annotated[str | None, Header()] = None,
) -> VerifiedCaller:
    """Enforces fail-closed Google-signed OIDC authentication for private AI endpoints.

    Prefer Cloud Run IAM (--no-allow-unauthenticated) alongside this application-layer
    verification of signature, issuer, audience, expiry, email verification, and allowlist.
    """
    if not settings.ai_service_auth_required:
        if settings.app_env in {"staging", "production"}:
            raise ServiceError(
                code="AUTH_MISCONFIGURED",
                message="Service authentication cannot be disabled in staging or production.",
                status_code=500,
            )
        return VerifiedCaller(email="local-dev@internal", issuer="local-dev-bypass")

    # Fail closed: an empty allowlist must never grant unrestricted access.
    if not settings.ai_allowed_invokers:
        raise ServiceError(
            code="AUTH_MISCONFIGURED",
            message="Authorized invoker allowlist is empty; refusing request.",
            status_code=500,
        )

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

    issuer = str(claims.get("iss", "")).strip()
    if issuer not in _TRUSTED_GOOGLE_ISSUERS:
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Untrusted token issuer.",
            status_code=401,
        )

    audience_claim = claims.get("aud")
    if audience_claim != settings.ai_service_audience:
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Token audience mismatch.",
            status_code=401,
        )

    email_verified = claims.get("email_verified")
    caller_email = str(claims.get("email", "")).strip().lower()
    if email_verified is not True or not caller_email:
        raise ServiceError(
            code="UNAUTHORIZED",
            message="Caller service identity is missing or unverified.",
            status_code=401,
        )

    if caller_email not in settings.ai_allowed_invokers:
        raise ServiceError(
            code="FORBIDDEN",
            message="Caller service account is not authorized to invoke this service.",
            status_code=403,
        )

    return VerifiedCaller(email=caller_email, issuer=issuer)
