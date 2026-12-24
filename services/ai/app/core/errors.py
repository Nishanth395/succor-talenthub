import re
import uuid
from typing import Any

from fastapi import Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

_SAFE_REQUEST_ID = re.compile(r"^[a-zA-Z0-9._-]{1,128}$")


def get_or_create_request_id(header_value: str | None) -> str:
    if header_value and _SAFE_REQUEST_ID.match(header_value.strip()):
        return header_value.strip()
    return f"req_{uuid.uuid4()}"


class ServiceError(Exception):
    """Domain/service error serialized to the shared API error envelope."""

    def __init__(
        self,
        code: str,
        message: str,
        status_code: int = 500,
        details: list[dict[str, str]] | None = None,
    ) -> None:
        super().__init__(message)
        self.code = code
        self.message = message
        self.status_code = status_code
        self.details = details or []


def error_response(
    *,
    code: str,
    message: str,
    status_code: int,
    request_id: str,
    details: list[dict[str, str]] | None = None,
) -> JSONResponse:
    error_body: dict[str, Any] = {
        "code": code,
        "message": message,
        "requestId": request_id,
    }
    if details:
        error_body["details"] = details
    return JSONResponse(
        status_code=status_code,
        content={"error": error_body},
        headers={"X-Request-Id": request_id},
    )


async def service_error_handler(request: Request, exc: ServiceError) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    return error_response(
        code=exc.code,
        message=exc.message,
        status_code=exc.status_code,
        request_id=request_id,
        details=exc.details,
    )


async def http_error_handler(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    code_map = {
        401: "UNAUTHORIZED",
        403: "FORBIDDEN",
        404: "NOT_FOUND",
        405: "METHOD_NOT_ALLOWED",
    }
    return error_response(
        code=code_map.get(exc.status_code, "HTTP_ERROR"),
        message=str(exc.detail),
        status_code=exc.status_code,
        request_id=request_id,
    )


async def validation_error_handler(request: Request, exc: RequestValidationError) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    details = [
        {
            "field": ".".join(str(part) for part in err["loc"]),
            "issue": err["msg"],
        }
        for err in exc.errors()
    ]
    return error_response(
        code="VALIDATION_ERROR",
        message="One or more fields failed validation.",
        status_code=422,
        request_id=request_id,
        details=details,
    )


async def unhandled_error_handler(request: Request, _exc: Exception) -> JSONResponse:
    request_id = getattr(request.state, "request_id", "req_unknown")
    return error_response(
        code="INTERNAL_SERVER_ERROR",
        message="An unexpected error occurred.",
        status_code=500,
        request_id=request_id,
    )
