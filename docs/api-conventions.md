# API Conventions — Succor TalentHub

Applies to both:
- **Public/User-facing API:** Next.js Route Handlers under `apps/web/src/app/api/v1/...`
- **Internal Task Endpoints:** Next.js Route Handlers under `apps/web/src/app/api/internal/...`
- **AI Microservice API:** FastAPI routers under `services/ai/app/api/v1/...`

---

## 1. URL & Versioning Conventions

- Prefix all APIs with `/v1` (`/api/v1/...` in Next.js, `/v1/...` in FastAPI).
- Use **plural lowercase kebab-case nouns** for resources:
  - `/api/v1/candidates`
  - `/api/v1/candidates/:candidateId/resumes`
  - `/api/v1/resumes/upload-intent`
  - `/api/v1/jobs/:jobId/submissions`
  - `/api/v1/accounts`
  - `/api/v1/offers`
  - `/api/v1/audit-logs`
  - `/api/v1/integrations/google/connect`
  - `/api/v1/integrations/microsoft/connect`
- Avoid verbs in resource paths except explicit workflow/action endpoints using POST (e.g., `/:id/complete`, `/:id/archive`, `/:id/download-url`, `/merge`).
- Breaking contract changes require a new version (`/v2`). Additive optional fields are non-breaking.

---

## 2. HTTP Methods & Status Codes

| Operation | Method | Typical Success Status |
| --- | --- | --- |
| Read resource or list | `GET` | `200 OK` |
| Create resource | `POST` | `201 Created` |
| Trigger async background job | `POST` | `202 Accepted` |
| Partial update | `PATCH` | `200 OK` |
| Replace idempotent sub-resource | `PUT` | `200 OK` |
| Soft delete / unlink | `DELETE` | `204 No Content` |

Error status codes:
- `400 Bad Request` — malformed JSON or invalid query format.
- `401 Unauthorized` — missing, expired, or invalid token.
- `403 Forbidden` — authenticated user lacks RBAC permission for the resource/action.
- `404 Not Found` — resource missing (or hidden from caller scope).
- `409 Conflict` — duplicate email, duplicate submission, version mismatch, or invalid state transition.
- `413 Payload Too Large` — file size exceeds policy.
- `415 Unsupported Media Type` — unsupported resume MIME type.
- `422 Unprocessable Entity` — schema validation failure (Zod / Pydantic).
- `429 Too Many Requests` — rate limit exceeded.
- `500 Internal Server Error` — unexpected server error (never leak stack traces or SQL text).
- `503 Service Unavailable` — transient upstream dependency failure (AI service, GCS, DB).

---

## 3. Authentication & Authorization Headers

### User-Facing API (`apps/web/src/app/api/v1/*`)
- Authenticate using a **Firebase Authentication ID token** (delivered via `HttpOnly; Secure; SameSite=Lax` session cookie for browser requests or `Authorization: Bearer <firebase_id_token>` for API clients). Firebase Auth is **identity only**.
- Every handler verifies the token server-side (`firebase-admin` with revocation check), resolves the authoritative user + role from **PostgreSQL**, and executes centralized `authorize(actor, permission, resource)` before any mutation or sensitive read.
- **AI endpoints note:** AI-generated parsing, similarity scores, and match outputs are assistive recommendations requiring human review — APIs never trigger automatic hiring, shortlisting, or rejection decisions.
- **Role-scoped field redaction:** sensitive fields (e.g., `bill_rate_*`, `commercial_terms`, `compensation_details`, `expected_compensation`) are omitted server-side for roles without permission.

### Internal & Service-to-Service API (`services/ai/v1/*` and `apps/web/src/app/api/internal/*`)
- Require Cloud Run IAM (`--no-allow-unauthenticated`) plus a **Google-signed OIDC ID token** in `Authorization: Bearer <oidc_token>`.
- Verify signature, trusted Google `iss`, `aud`, expiry, `email_verified=true`, and caller service account email against a non-empty `AI_ALLOWED_INVOKERS` allowlist (fails closed if empty).
- Reject all browser origins (no CORS wildcard; private Cloud Run ingress/IAM).

---

## 4. Standard Response Envelopes

### Single Resource Success
```json
{
  "data": {
    "id": "b6d9f1a0-2c34-4f88-9d21-1f8e7c5a3b12",
    "fullName": "Priya Nair",
    "status": "ACTIVE"
  },
  "meta": {
    "requestId": "req_01JXYZ..."
  }
}
```

### Collection / Paginated Success
```json
{
  "data": [],
  "pagination": {
    "mode": "cursor",
    "limit": 25,
    "nextCursor": "eyJpZCI6Ii4uLiJ9",
    "hasMore": true
  },
  "meta": {
    "requestId": "req_01JXYZ..."
  }
}
```
- Prefer **cursor-based pagination** (`cursor`, `limit`, default `25`, max `100`) for large lists (`candidates`, `resumes`, `audit_logs`).
- Offset pagination is permitted only for small bounded tables or admin views with explicit `limit <= 100`.

### Error Envelope (Consistent across Next.js & FastAPI)
```json
{
  "error": {
    "code": "VALIDATION_ERROR",
    "message": "One or more fields failed validation.",
    "details": [
      {
        "field": "primaryEmail",
        "issue": "Must be a valid email address."
      }
    ],
    "requestId": "req_01JXYZ..."
  }
}
```
- `code` is a stable, machine-readable `UPPER_SNAKE_CASE` string (e.g., `UNAUTHORIZED`, `FORBIDDEN`, `CANDIDATE_DUPLICATE`, `RESUME_TYPE_UNSUPPORTED`, `INVALID_STAGE_TRANSITION`).
- Never return raw database errors, file paths, or stack traces.

---

## 5. Field Naming & Serialization

- **JSON payloads:** `camelCase` across public `apps/web` APIs.
- **Database columns:** `snake_case`.
- **FastAPI internal API:** accepts/returns `camelCase` aliases via Pydantic `alias_generator=to_camel` (or explicit contract documentation per endpoint) so cross-service payloads remain consistent.
- **Dates/Timestamps:** ISO 8601 UTC strings (`2026-12-24T17:00:00Z`).
- **IDs:** UUID v4 strings.
- **Money:** decimal string or structured `{ "amount": "125000.00", "currency": "INR" }` — never floating-point arithmetic for billing/salary values.

---

## 6. Input Validation & File Upload Rules

- **Next.js (`apps/web`):** Validate body, route params, and query params with **Zod** inside every route handler/service boundary. Reject unknown keys (`.strict()`) on write payloads.
- **FastAPI (`services/ai`):** Validate all payloads with **Pydantic v2** (`extra="forbid"`).
- **Resume uploads:**
  - Allowed MIME types: `application/pdf`, `application/vnd.openxmlformats-officedocument.wordprocessingml.document` (DOCX).
  - Default max file size: `10 MB` (configurable via env).
  - Validate both declared MIME type and file signature (magic bytes) post-upload before parsing.
  - Sanitize `originalFilename` (strip path separators/control chars); storage keys are always server-generated UUID paths.

---

## 7. Filtering, Sorting & Search Parameters

- Filters use explicit query keys: `?status=ACTIVE&sourceChannel=EMAIL_GMAIL&minExperience=3`
- Sorting uses allowlisted fields only: `?sortBy=updatedAt&sortDir=desc` (reject arbitrary column names).
- Hybrid candidate search endpoint (`POST /api/v1/search/candidates`): accepts query text, structured filters, and search mode (`KEYWORD`, `SEMANTIC`, `HYBRID`), returning ranked results with relevance score and match highlights.

---

## 8. Idempotency, Concurrency & Audit Requirements

- **Idempotency:** Support `Idempotency-Key` header on retry-sensitive mutations (resume completion, submission creation, offer creation, outbound email send). All Cloud Tasks handlers must be inherently idempotent.
- **Optimistic Concurrency:** Sensitive state transitions (e.g., offer approval, candidate merge, pipeline stage updates) validate current state inside a DB transaction.
- **Audit Logging:** Any state-changing operation on users, roles, candidates, resumes (including download URL issuance), jobs, submissions, offers, onboarding, or OAuth integrations emits an `audit_logs` record inside the same transaction whenever possible.
- **Request Tracing:** Propagate `X-Request-Id` and Cloud Trace `traceparent` headers from `apps/web` to `services/ai`.

---

## 9. Rate Limiting & Security Headers

- Apply sensible rate limits on auth sync, search, AI matching, and signed-URL endpoints.
- Set strict security headers on `apps/web`: `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, and a restrictive Content Security Policy (CSP).
