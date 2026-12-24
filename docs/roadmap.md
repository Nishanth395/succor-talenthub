# Development Roadmap — Succor TalentHub

Strict rule: **do not advance to the next phase until the current phase passes all of its exit checks.**

---

## Phase Overview

```mermaid
flowchart LR
    P0["Phase 0: Architecture & Docs"] --> P1["Phase 1: Core Scaffolding & Design System"]
    P1 --> P2["Phase 2: DB Schema, Auth & RBAC"]
    P2 --> P3["Phase 3: Candidates, Resumes & Private GCS"]
    P3 --> P4["Phase 4: FastAPI AI Service & pgvector Search"]
    P4 --> P5["Phase 5: Accounts, Jobs & Pipeline"]
    P5 --> P6["Phase 6: HR Offers, Onboarding & Audit UI"]
    P6 --> P7["Phase 7: Gmail & Microsoft 365 Integrations"]
    P7 --> P8["Phase 8: Hardening, Cloud Run Deploy & Launch"]
```

---

## Phase 0 — Architecture & Documentation *(Approved)*
**Goal:** Align on repository layout, architecture, database schema, API standards, coding conventions, and phased plan before writing application code.

- [x] Inspect local workspace and environment (`Node 24.14.0`, `npm 11.9.0`, `Python 3.13.5`, `Git 2.52.0`).
- [x] Create repository directory structure.
- [x] Author `README.md`, `architecture.md`, `database-design.md`, `api-conventions.md`, `conventions.md`, and `roadmap.md`.
- [x] Stakeholder approval of architecture, DB design (PostgreSQL 16 + `pgvector` + Drizzle), RBAC matrix, GCP region (`asia-south1`), Vertex AI provider abstraction, and neutral design tokens.

---

## Phase 1 — Core Scaffolding, Tooling & Design System *(Current Phase)*
**Goal:** Bootstrappable, independently testable skeletons for `apps/web` and `services/ai`, CI checks, and foundational Tailwind/shadcn UI shell.

- Initialize Next.js (App Router, TypeScript strict), Tailwind CSS, shadcn/ui in `apps/web`.
- Initialize FastAPI project (`pyproject.toml`, `ruff`, `mypy`, `pytest`, `/healthz`) in `services/ai`.
- Configure design system tokens and core shared components (`AppShell`, `PageHeader`, `StatusBadge`, `DataTable`, `ConfirmDialog`).
- Add root lint/typecheck/test scripts and `.github/workflows/ci.yml`.
- Add Dockerfiles for `apps/web` and `services/ai` (multi-stage, non-root user).
- **Exit Gate:** `apps/web` and `services/ai` lint, typecheck, test, build, and boot locally; `/healthz` responds `200 OK` on both.

---

## Phase 2 — Database Migrations, Identity Platform Auth & Five-Role RBAC
**Goal:** Working PostgreSQL (`pgvector`) migrations, secure authentication, user sync, and server-enforced RBAC across all five roles.

- Add initial SQL migrations in `db/migrations/` (extensions, `users`, `roles`, `user_roles`, `audit_logs` with append-only DB grants).
- Add reference seed for the 5 roles + dev-only local seed script.
- Integrate Google Cloud Identity Platform token verification in `apps/web/src/lib/auth`.
- Build `auth`, `users`, and `audit` domain modules with centralized `authorize(actor, permission, resource)`.
- Implement admin UI for user management and role assignment (Super Admin only).
- **Exit Gate:** Migrations apply cleanly from scratch; RBAC unit/integration tests pass for all 5 roles (including denied cases); audit logs capture role changes and logins.

---

## Phase 3 — Shared Candidate Database & Private Resume Storage
**Goal:** Shared candidate registry with deduplication, direct-to-GCS private resume uploads, uploader attribution, and full version history.

- Add migrations for `candidates`, `skills`, `candidate_skills`, `candidate_notes`, `resume_versions`, `resume_events`.
- Implement GCS signed V4 upload/download URL generation with strict MIME/size checks and SHA-256 verification.
- Build `candidates` and `resumes` modules + UI pages (list, create/edit, detail view, version history timeline, attribution display).
- Add duplicate detection (email, phone, SHA-256 file hash) and manager/admin merge workflow.
- Wire Cloud Tasks stub/queue producer for upload completion -> parse trigger (real Cloud Tasks in GCP, clean adapter interface locally).
- **Exit Gate:** Integration tests verify private bucket enforcement, immutable version history, accurate uploader attribution, signed download audit events, and duplicate detection.

---

## Phase 4 — FastAPI AI Service & Semantic Search (`pgvector`)
**Goal:** Production-grade AI resume processing pipeline and hybrid keyword + semantic candidate search.

- Add migrations for `candidate_embeddings` and `job_embeddings` with HNSW indexes.
- Implement FastAPI endpoints: `/v1/resumes/parse`, `/v1/embeddings/generate`, `/v1/search/semantic`, `/v1/jobs/match`.
- Enforce OIDC service-to-service authentication and Pydantic strict schemas in `services/ai`.
- Handle PDF/DOCX extraction off the event loop, structured JSON extraction via LLM, skill normalization, and failure/retry states.
- Build hybrid search UI (structured filters + semantic natural-language query + match score explanation).
- **Exit Gate:** `pytest` suite passes for parsing, malformed file rejection, and OIDC auth checks; end-to-end upload -> parse -> embed -> semantic search works against real PostgreSQL + `pgvector`.

---

## Phase 5 — Client Accounts, Jobs & Recruitment Pipeline
**Goal:** End-to-end requisition and submission workflow connecting Account Team, Managers, and Recruiters.

- Add migrations for `accounts`, `account_contacts`, `jobs`, `job_assignments`, `submissions`, `interviews`.
- Build `accounts`, `jobs`, and `pipeline` modules with role-scoped commercial field redaction (`bill_rate_*`, `commercial_terms`).
- Implement UI for account management, job intake/assignment, Kanban/table pipeline view, candidate-to-job matching (via `services/ai`), and interview scheduling.
- **Exit Gate:** Tests verify unique `(job_id, candidate_id)` submissions, exact `resume_version_id` snapshots, valid stage transitions, and field redaction for non-Account roles.

---

## Phase 6 — HR Offers, Onboarding & Audit Dashboard
**Goal:** Complete hiring lifecycle from selection to workforce onboarding with full governance visibility.

- Add migrations for `offers` and `onboarding_records`.
- Build `hr` module (offer approvals, compensation confidentiality, onboarding checklist, employee code assignment).
- Build Audit Log explorer UI for `SUPER_ADMIN` (and scoped views for `MANAGER` / `HR`) with filtering and export controls.
- **Exit Gate:** RBAC tests confirm only `HR` and `SUPER_ADMIN` can access compensation/onboarding details; audit explorer filters accurately by actor, entity, action, and date range.

---

## Phase 7 — Google Workspace & Microsoft 365 Integrations
**Goal:** Dual-provider email sync, automated resume ingestion from inbox attachments, and outbound communication.

- Add migrations for `oauth_connections` and `email_messages`.
- Implement Cloud KMS envelope encryption helper for OAuth tokens at rest.
- Implement `MailProviderAdapter` with `GmailAdapter` (History ID delta sync) and `MicrosoftGraphAdapter` (Delta link sync).
- Wire Cloud Tasks (`email-sync-queue`, `notifications-queue`) and Cloud Scheduler sync/watch renewal jobs.
- Feed ingested email resume attachments into the Phase 3 `resume_versions` pipeline (`EMAIL_GMAIL` / `EMAIL_M365`) with full attribution.
- **Exit Gate:** Encrypted token storage verified; idempotent delta sync tests pass for both adapters; duplicate attachments do not create redundant parse jobs; outbound emails send cleanly.

---

## Phase 8 — Security Hardening, Infrastructure & Cloud Run Launch
**Goal:** Production deployment on Google Cloud with observability, backups, DR drills, and security sign-off.

- Provision Terraform infrastructure (`infra/terraform/`): Cloud SQL (private IP, PITR backups), private GCS bucket, Identity Platform, Cloud Run (`web` public, `ai` private), Cloud Tasks, Cloud Scheduler, Secret Manager, KMS, least-privilege IAM.
- Configure Cloud Logging dashboards, uptime checks, error alerting, and dead-letter queue alerts.
- Run security review: dependency audit, OWASP checks, CSP/security headers, RBAC penetration test matrix, Playwright E2E suite.
- Document runbooks (DB restore, secret rotation, failed task replay, embedding model migration).
- **Exit Gate:** Staging soak test and E2E suite pass; zero high/critical security findings; production go-live approved.
