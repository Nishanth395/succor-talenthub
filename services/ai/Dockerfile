# syntax=docker/dockerfile:1

FROM python:3.13.5-slim AS builder
WORKDIR /app

COPY pyproject.toml ./
COPY app ./app
# Install base runtime dependencies (add `.[vertex]` when Vertex AI processing is enabled in Phase 4).
RUN pip install --no-cache-dir --prefix=/install .

FROM python:3.13.5-slim AS runner
WORKDIR /app
ENV PYTHONDONTWRITEBYTECODE=1
ENV PYTHONUNBUFFERED=1
ENV PORT=8080

RUN groupadd --system --gid 1001 appgroup \
    && useradd --system --uid 1001 --gid appgroup appuser

COPY --from=builder /install /usr/local
COPY --chown=appuser:appgroup app ./app

USER appuser
EXPOSE 8080

# Use `exec` so uvicorn becomes PID 1 and handles SIGTERM for graceful Cloud Run shutdown.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT} --timeout-graceful-shutdown 15"]
