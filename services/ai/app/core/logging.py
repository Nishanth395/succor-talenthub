import json
import logging
import re
from datetime import datetime, timezone
from typing import Any

REDACTED_KEY_PATTERN = re.compile(
    r"password|secret|token|authorization|cookie|api[-_]?key|credential|private[-_]?key|resume[-_]?text",
    re.IGNORECASE,
)


def redact_sensitive(value: Any, depth: int = 0) -> Any:
    if depth > 5:
        return "[TRUNCATED]"
    if isinstance(value, dict):
        return {
            key: "[REDACTED]"
            if REDACTED_KEY_PATTERN.search(str(key))
            else redact_sensitive(entry, depth + 1)
            for key, entry in value.items()
        }
    if isinstance(value, list):
        return [redact_sensitive(item, depth + 1) for item in value]
    return value


class JsonFormatter(logging.Formatter):
    """Structured JSON formatter compatible with Google Cloud Logging."""

    def format(self, record: logging.LogRecord) -> str:
        payload: dict[str, Any] = {
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "severity": record.levelname,
            "service": "talenthub-ai",
            "logger": record.name,
            "message": record.getMessage(),
        }
        request_id = getattr(record, "request_id", None)
        if request_id:
            payload["requestId"] = request_id
        context = getattr(record, "context", None)
        if isinstance(context, dict):
            payload["context"] = redact_sensitive(context)
        return json.dumps(payload, default=str)


def configure_logging(level: str = "INFO") -> None:
    root = logging.getLogger()
    root.setLevel(level)
    handler = logging.StreamHandler()
    handler.setFormatter(JsonFormatter())
    root.handlers = [handler]
