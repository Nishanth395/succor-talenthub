# Architecture Documentation — Succor TalentHub

## 1. Architectural Vision & Style

Succor TalentHub uses a **hybrid Firebase + Google Cloud two-deployable architecture** in region **`asia-south1`**:

1. **Identity Layer (`Firebase Authentication`)**: Handles user sign-in, session tokens, and identity federation **only**. **No Firestore** is used as a database.
2. **Modular Monolith (`apps/web`)**: Next.js (App Router, React, TypeScript) serving both the UI and the backend application layer on Google Cloud Run. Domain logic is cleanly separated into isolated server modules under `apps/web/src/modules/` so the team gets rapid iteration, strong transactional integrity, and simple operations without premature microservice complexity.
3. **AI Service (`services/ai`)**: A separate, independently deployable **Python + FastAPI** service dedicated to CPU/IO-intensive document parsing, structured LLM extraction, embedding generation, and semantic search scoring. It is deployed as a **private** Cloud Run service callable only by trusted GCP service identities via OIDC.

**PostgreSQL (Google Cloud SQL PostgreSQL 16 with `pgvector`, dev target `cloudsql_dev`, region `asia-south1`)** is the single source of truth for internal users, roles, permissions, candidate records, and all business data. All resume/document binaries live in a **private Google Cloud Storage (GCS) bucket** (compatible with Firebase Storage / Cloud Storage APIs) accessed exclusively through backend authorization and short-lived signed URLs.

---

## 2. System Context Diagram

```mermaid
flowchart TB
    Users["Users (Recruiter, Manager, HR, Account Team, Super Admin)"]
    Browser["Web Browser"]
    FB["Firebase Authentication (Identity Only — No Firestore)"]
    Web["Cloud Run: apps/web (Next.js Modular Monolith)"]
    AI["Cloud Run (Private): services/ai (FastAPI AI Service)"]
    DB["Cloud SQL: PostgreSQL 16 + pgvector (asia-south1)"]
    GCS["Private Cloud Storage Bucket"]
    Tasks["Cloud Tasks & Cloud Scheduler"]
    SecretMgr["Secret Manager & Cloud KMS"]
    Gmail["Google Workspace (Gmail / Calendar API)"]
    Graph["Microsoft 365 (Graph API)"]

    Users --> Browser
    Browser -->|Sign-in / Refresh Token| FB
    Browser -->|HTTPS + Firebase ID Token Cookie/Bearer| Web
    Browser -.->|Short-lived Signed URL Upload/Download| GCS

    Web -->|Verify ID Token & Revocation| FB
    Web -->|Read/Write Transactions| DB
    Web -->|Generate Signed URLs / Stream Metadata| GCS
    Web -->|Enqueue Async Jobs| Tasks
    Web -->|Read Secrets / Encrypt OAuth Tokens| SecretMgr
    Web -->|Sync Mail / Send Emails| Gmail
    Web -->|Sync Mail / Send Emails| Graph

    Tasks -->|OIDC Push Delivery| Web
    Tasks -->|OIDC Push Delivery| AI

    Web -->|OIDC Internal HTTP| AI
    AI -->|Fetch Resume Bytes via SA| GCS
    AI -->|Store Parsed JSON & Embeddings| DB
```

---

## 3. Modular Monolith Boundaries (`apps/web/src/modules/`)

Each module owns its **domain services, repository queries, Zod validation schemas, authorization policies, and unit/integration tests**. Modules communicate through exported service interfaces — never by reaching directly into another module's internal DB helper files.

| Module | Responsibility |
| --- | --- |
| `auth` | Firebase Auth ID token verification (`firebase-admin`), user session sync, DB-authoritative RBAC policy engine, centralized `authorize()` guards |
| `users` | Internal user profiles, role assignments, team/department mapping, active/deactivated status |
| `candidates` | Shared candidate registry, CRUD, deduplication checks, tags, notes, ownership-agnostic visibility |
| `resumes` | Resume upload orchestration, GCS signed URL generation, version history, uploader attribution |
| `jobs` | Requisitions/job openings, skill requirements, headcount, priority, assignment to recruiters |
| `pipeline` | Candidate-to-job submissions, interview stages, feedback scorecards, status transitions |
| `accounts` | Client accounts, contacts, billing/rate metadata (Account Team scoped), job linkage |
| `hr` | Selected candidates, offer management, onboarding checklists, workforce records |
| `search` | Hybrid search orchestration (keyword filters + semantic vector query delegated to `services/ai`) |
| `integrations` | Google Workspace (Gmail API) & Microsoft 365 (Graph API) OAuth connections, token vaulting, sync cursors |
| `audit` | Append-only audit log writer and privileged query interface |
| `admin` | System settings, integration health, job queues visibility, RBAC management |

### Dependency Rule

```text
app/ (pages & route handlers)  -->  modules/<domain>/service  -->  modules/<domain>/repository  -->  lib/db
                                              |
                                              +-->  lib/auth (policy check)
                                              +-->  modules/audit (record event)
                                              +-->  lib/tasks (enqueue background job)
                                              +-->  lib/ai-client (OIDC call to services/ai)
```

- Route handlers stay thin: authenticate, validate input with Zod, call module service, return standardized JSON envelope.
- React Server Components may read via module query functions (with server-side auth check already applied).
- Client Components never import server-only modules (`server-only` package guard enforced).

---

## 4. Separate FastAPI AI Service (`services/ai`)

Why separate? Python has the strongest ecosystem for PDF/DOCX extraction, NLP, and ML libraries, and separating it lets us scale memory/concurrency independently from the web app without increasing Next.js cold starts.

| Endpoint | Purpose | Caller |
| --- | --- | --- |
| `GET /healthz` | Liveness/readiness probe | Cloud Run |
| `POST /v1/resumes/parse` | Download resume from private GCS, extract raw text & structured JSON profile (contact, skills, experience, education) | Cloud Tasks / `apps/web` |
| `POST /v1/embeddings/generate` | Generate vector embeddings for candidate profiles or job descriptions | Cloud Tasks / `apps/web` |
| `POST /v1/search/semantic` | Embed query string, execute similarity ranking over `pgvector` with RBAC-safe filters | `apps/web` |
| `POST /v1/jobs/match` | Score and explain candidate-to-job fit (keyword overlap + vector similarity + structured criteria) | `apps/web` / Cloud Tasks |

**Security:** `services/ai` rejects unauthenticated calls (`--no-allow-unauthenticated` on Cloud Run IAM plus app-level OIDC audience verification). It never talks directly to the browser.

**Human-in-the-Loop AI Governance:** All outputs produced by `services/ai` (parsed resume profiles, extracted skills, embeddings, similarity rankings, and candidate-to-job match scores) are strictly **assistive signals requiring human review**. The platform **never** makes automated shortlisting, rejection, offer, or hiring decisions.

**AI Provider Abstraction:** `services/ai` accesses generative and embedding models exclusively through abstract provider interfaces (`LLMProvider`, `EmbeddingProvider`). Vertex AI is the primary adapter. Generative model (`gemini-3.8-flash` proposed) and embedding provider/model/dimensions are strictly configurable via environment settings and recorded alongside stored embeddings — never hardcoded. Before sending candidate documents to any model in staging/production, verify regional availability in `asia-south1`, billing, quotas, retention, and data-residency compliance.

**GCP Build & Delivery:** Container images are built via **Cloud Build**, pushed to **Artifact Registry** (`asia-south1`), and deployed to **Cloud Run**. See [operations-and-deployment.md](operations-and-deployment.md) for service accounts, IAM, and environment details.

**Independence:** `services/ai` has its own `Dockerfile`, `pyproject.toml`, Pydantic schemas, test suite (`pytest`), and CI checks.

---

## 5. Authentication & Five-Role RBAC Model

### Authentication Flow (Firebase Auth — Identity Only)
- Users authenticate via **Firebase Authentication** (email/password + optional Google Workspace / Microsoft SSO federation). Firebase is used **strictly for identity** — no Firestore collections, user profiles, roles, or candidate data are stored in Firebase.
- The browser obtains a short-lived Firebase ID token. The Next.js backend verifies signature, issuer, audience, expiration, and revocation state (`checkRevoked: true`) on every request via `firebase-admin`.
- **PostgreSQL is the single source of truth** for internal user records, active/deactivated status, roles, permissions, candidate records, and all business data (`users` + `user_roles`). Roles may optionally be mirrored to Firebase custom claims strictly as a UI hint. **Server-side authorization always checks the authoritative PostgreSQL role and executes centralized `authorize(actor, permission, resource)` checks.**

### Role Definitions & Permission Matrix

Legend: `Full` = create/read/update/archive, `RW` = create/read/update, `R` = read, `Scoped` = own/assigned records only, `—` = denied.

| Capability / Domain | `RECRUITER` | `MANAGER` | `HR` | `ACCOUNT_TEAM` | `SUPER_ADMIN` |
| --- | :---: | :---: | :---: | :---: | :---: |
| Shared Candidate Database (search/view) | R (all) | R (all) | — | R (submitted to managed accounts only) | Full |
| Candidates (create/update/add notes) | RW (all) | RW (all) | — | — | Full |
| Candidate Merge / Permanent Delete | — | — (or elevated policy*) | — | — | Full (audited) |
| Resumes (upload & view attribution history) | RW (all) | RW (all) | — | R (submitted to managed accounts only) | Full |
| Resumes (signed download URL) | R (all) | R (all) | — | R (submitted to managed accounts only) | Full |
| Jobs / Requisitions (view active jobs) | R (all active) | R (all) | — | R (managed accounts) | Full |
| Jobs / Requisitions (create/update/manage) | RW (assigned jobs) | Full | — | RW (managed accounts intake) | Full |
| Jobs (assign / reassign recruiters) | — | Full | — | — | Full |
| Pipeline & Submissions (move stages) | RW (assigned jobs) | Full | — | R (managed accounts) | Full |
| Client Accounts & Contacts | R (job-linked) | R | — | Full (managed accounts) | Full |
| Commercial Rates / Margin / Billing Data | — | R (summary) | — | Full (managed accounts only) | Full |
| HR Offers, Onboarding & Workforce Records | — | — | Full | — | Full |
| Email Integration (own mailbox) | RW (self) | RW (self) | RW (self) | RW (self) | Full |
| Audit Logs | — | R (team scope) | R (HR scope) | — | R (all) |
| User, Role & System Admin | — | — | — | — | Full |

> Every server mutation enforces this matrix via a centralized `authorize(actor, permission, resource)` policy check before executing business logic. UI hiding is strictly for UX and never treated as security.
>
> *Approved rule: Candidate merging, permanent deletion, and sensitive administrative actions require elevated permissions (`SUPER_ADMIN`, or explicitly granted elevated policy) and mandatory audit logging. Candidate uploader attribution is always preserved across updates and merges. HR access is strictly limited to employee and workforce management data.

---

## 6. Resume Storage, Attribution & Processing Pipeline

```mermaid
sequenceDiagram
    actor R as Recruiter
    participant Web as apps/web
    participant DB as Cloud SQL (Postgres)
    participant GCS as GCS (Private Bucket)
    participant Tasks as Cloud Tasks
    participant AI as services/ai (FastAPI)

    R->>Web: POST /api/v1/resumes/upload-intent (filename, mime, size, candidateId?)
    Web->>Web: Authorize + validate file type & size limits
    Web->>DB: Insert resume_versions (status=PENDING_UPLOAD, uploaded_by=actor.id)
    Web->>GCS: Generate V4 Signed PUT URL (5 min TTL, locked Content-Type & size)
    Web-->>R: { resumeVersionId, uploadUrl, storageKey }

    R->>GCS: HTTP PUT file directly to private bucket
    R->>Web: POST /api/v1/resumes/{id}/complete
    Web->>GCS: Verify object exists, size & checksum match
    Web->>DB: Update status=UPLOADED + append audit_log + resume_events
    Web->>Tasks: Enqueue parse & embed task (idempotent task ID)
    Web-->>R: 202 Accepted

    Tasks->>AI: POST /v1/resumes/parse (OIDC)
    AI->>GCS: Read file via service account
    AI->>AI: Extract text, structured profile, compute SHA-256
    AI->>AI: Generate pgvector embedding
    AI->>DB: Save parsed_data, content_hash, embedding, status=PROCESSED
    AI-->>Tasks: 200 OK
```

Key properties:
- **Zero public bucket access** (uniform bucket-level access + public access prevention enforced).
- **Immutable version history:** uploading a new resume for an existing candidate creates a new `resume_versions` row rather than overwriting the previous file.
- **Uploader attribution:** `uploaded_by`, `uploaded_at`, `source_channel` (`WEB_UPLOAD`, `EMAIL_GMAIL`, `EMAIL_M365`, `BULK_IMPORT`), and original filename are permanently recorded.
- **Safe downloading:** downloads issue short-lived V4 signed GET URLs (default 5 min TTL) only after server authorization and audit logging (`RESUME_DOWNLOADED`).
- **Large file path:** Direct-to-GCS signed PUT avoids Cloud Run request size limits and keeps binary payloads out of the web app's memory.

---

## 7. Google Workspace & Microsoft 365 Integrations

Both providers sit behind a common internal `MailProviderAdapter` interface inside `apps/web/src/modules/integrations/`:

- **Google Workspace (`GmailAdapter`)**: Gmail API (`gmail.readonly` / `gmail.send` / optional Calendar scope) using OAuth 2.0 + incremental History ID sync (`users.history.list`).
- **Microsoft 365 (`MicrosoftGraphAdapter`)**: Microsoft Graph API (`Mail.Read`, `Mail.Send`, `Calendars.ReadWrite` as needed) using OAuth 2.0 + delta query tokens.

Design safeguards:
- OAuth access & refresh tokens are encrypted at rest with **Cloud KMS envelope encryption** before storage in `oauth_connections`.
- Incoming emails with resume attachments are processed asynchronously via **Cloud Tasks** (`email-sync-queue`) and enter the exact same `resumes` attribution pipeline with `source_channel = 'EMAIL_GMAIL'` or `'EMAIL_M365'`.
- Periodic delta sync and webhook/subscription renewal are driven by **Cloud Scheduler**.

---

## 8. Background Processing & Reliability

| Queue / Schedule | Trigger | Purpose | Retry Policy |
| --- | --- | --- | --- |
| `resume-processing-queue` | Cloud Tasks (on upload/email ingest) | Call `services/ai` to parse resume & compute embeddings | Exponential backoff, max 5 retries, dead-letter alert |
| `email-sync-queue` | Cloud Scheduler (every 5–15 min) / Webhook | Incremental Gmail & MS Graph inbox sync | Exponential backoff, idempotent by provider message ID |
| `notifications-queue` | Cloud Tasks | Outbound emails (status updates, interview invites) | Exponential backoff, idempotent by event ID |
| `daily-maintenance` | Cloud Scheduler (daily) | Clean expired `PENDING_UPLOAD` records, renew Graph/Gmail watches, verify index health | Alert on failure |

All task handlers are **idempotent** and verify **Google-signed OIDC tokens** from the Cloud Tasks/Scheduler service account.

---

## 9. Security & Compliance Architecture

- **Secrets:** Managed exclusively in Google Secret Manager and injected into Cloud Run at runtime. No secrets in frontend code (`NEXT_PUBLIC_` restricted to public Firebase client config only).
- **Transport & Storage:** HTTPS everywhere; Cloud SQL with private IP + SSL enforced; GCS encrypted at rest (Google-managed or CMEK).
- **Least-Privilege IAM:** Separate service accounts for `apps/web`, `services/ai`, `cloud-tasks-invoker`, and CI/CD deployer.
- **Input Validation:** Zod schemas on every Next.js API route; Pydantic v2 models on every FastAPI endpoint.
- **SQL Injection Defense:** Parameterized queries / ORM query builder only; zero string-interpolated SQL.
- **Auditability:** Append-only `audit_logs` table (application DB user has `INSERT` + `SELECT` only, no `UPDATE`/`DELETE` grant).
- **Observability:** Structured JSON logs (Cloud Logging) with `request_id`, `trace_id`, `actor_id`, and error codes — never logging PII payloads, tokens, or raw resume text.

---

## 10. Key Architecture Decision Records (ADRs)

| ADR | Decision | Rationale | Trade-off |
| --- | --- | --- | --- |
| ADR-001 | Modular monolith (`apps/web`) + separate AI service (`services/ai`) | Balances developer velocity and strong DB transactions with Python AI ecosystem isolation | Slightly more deploy/IAM setup than a single container |
| ADR-002 | Cloud SQL PostgreSQL + `pgvector` for relational & vector data | Single transactional DB; eliminates sync lag between candidate filters and semantic search | Needs HNSW index tuning as dataset scales past millions of vectors |
| ADR-003 | Drizzle ORM + Drizzle Kit with version-controlled SQL migrations in `db/migrations/` | Type-safe schema & queries for `apps/web` with reviewed SQL as the single source of truth; no auto-migrations on startup | Requires coordinating SQL updates with FastAPI queries |
| ADR-004 | Direct-to-GCS V4 signed URL uploads | Supports large resumes, avoids buffering binaries in Cloud Run, keeps bucket fully private | Requires two-step intent + completion flow and stale-upload cleanup job |
| ADR-005 | Unified `MailProviderAdapter` for Gmail & MS Graph | Avoids duplicating resume-ingestion and outbound email logic across ecosystems | Lowest-common-denominator interface with provider-specific sync cursors |
| ADR-006 | DB-authoritative RBAC mirrored as optional Firebase Auth claim hints | Prevents stale permissions after role revocation or demotion; keeps PostgreSQL authoritative | Extra indexed lookup (easily cached briefly if needed) |
| ADR-007 | Hybrid Firebase Auth (identity only) + Cloud SQL PostgreSQL 16 — **No Firestore** | Fast, secure managed authentication without splitting transactional relational/vector data across two databases | Requires verifying Firebase tokens & maintaining internal `users` sync table |
| ADR-008 | Human-in-the-loop AI governance (no automated hiring decisions) | Mitigates bias, compliance, and hallucination risk in recruitment workflows | Requires explicit recruiter/manager review UI for parsed profiles and matches |
| ADR-009 | Managed Cloud SQL dev target (`cloudsql_dev`, `asia-south1`) | Matches production PostgreSQL 16 + `pgvector` behavior early and avoids local-only drift | Requires Auth Proxy and separate migrator/app DB roles for development |
