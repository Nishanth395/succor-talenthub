# Succor TalentHub

Cloud-based recruitment and workforce management platform for **Succor Technology Services**.

> **Status:** Phase 1 (Core Scaffolding, Tooling & Design System) in progress. Phase 0 approved.

---

## Core Capabilities

- **Shared Candidate Database** accessible to all authorized recruiters, with duplicate detection and full resume attribution.
- **Resume Uploader Attribution & History** tracking every uploaded resume version, uploader, timestamp, source channel, and parse status.
- **Private Document Storage** on Google Cloud Storage (uniform bucket-level access, no public objects, short-lived signed URLs).
- **AI-Powered Talent Intelligence** via a dedicated FastAPI service (resume parsing, structured skill extraction, embeddings, and `pgvector` semantic search).
- **Role-Based Access Control (RBAC)** with server-enforced permissions for five roles: `RECRUITER`, `MANAGER`, `HR`, `ACCOUNT_TEAM`, and `SUPER_ADMIN`.
- **Dual Productivity Suite Support** for both Google Workspace (Gmail API) and Microsoft 365 (Microsoft Graph API).
- **Auditability & Background Processing** via append-only audit logs, Google Cloud Tasks, and Cloud Scheduler.

---

## Technology Stack

| Layer | Technology |
| --- | --- |
| Main Application (Modular Monolith) | Next.js (App Router), React, TypeScript |
| UI & Design System | Tailwind CSS, shadcn/ui |
| AI Microservice | Python 3.13, FastAPI, Pydantic v2 |
| Database & Vector Search | Google Cloud SQL (PostgreSQL 16 + `pgvector`), Drizzle ORM & Drizzle Kit |
| Private File Storage | Google Cloud Storage (GCS) |
| Authentication | Google Cloud Identity Platform |
| Compute / Build / Registry | Google Cloud Run, Cloud Build, Artifact Registry (`asia-south1`) |
| Async Jobs & Cron | Google Cloud Tasks & Cloud Scheduler |
| Email / Calendar Integrations | Gmail API & Microsoft Graph API |

---

## Repository Structure

```text
Succor-talentHub/
├── README.md
├── .gitignore
├── .env.example
├── docs/
│   ├── architecture.md          # System design, RBAC, security, integrations, ADRs
│   ├── database-design.md       # PostgreSQL + pgvector schema, ERD, indexing, migrations
│   ├── api-conventions.md       # REST & FastAPI standards, auth, errors, pagination
│   ├── conventions.md           # Coding standards, testing rules, design system tokens
│   └── roadmap.md               # Phased delivery plan with verification gates
├── apps/
│   └── web/                     # Next.js modular monolith (UI + server domain modules)
│       ├── src/
│       │   ├── app/             # Next.js App Router pages & thin API route handlers
│       │   ├── components/      # ui/ (shadcn primitives) & shared/ (reusable patterns)
│       │   ├── modules/         # Bounded domain modules with server-side business logic
│       │   ├── lib/             # Cross-cutting infrastructure clients (DB, GCS, Auth, Log)
│       │   └── styles/          # Tailwind & design system tokens
│       └── tests/               # Unit, integration, and authorization tests
├── services/
│   └── ai/                      # Separate FastAPI AI service
│       ├── app/
│       │   ├── api/             # FastAPI versioned routers (/v1/...)
│       │   ├── core/            # Settings, OIDC verification, structured logging
│       │   ├── services/        # Resume parsing, extraction, embeddings, ranking
│       │   └── schemas/         # Pydantic v2 request/response schemas
│       └── tests/               # pytest unit & contract tests
├── db/
│   ├── migrations/              # Versioned SQL migrations (single source of truth)
│   └── seeds/                   # Local/dev-only seed data (never run in production)
├── infra/
│   ├── cloud-run/               # Cloud Run service manifests / config
│   ├── terraform/               # GCP infrastructure as code
│   └── scripts/                 # Local dev & CI helper scripts
└── .github/
    └── workflows/               # CI/CD pipelines
```

---

## Documentation Index

1. [Architecture Documentation](docs/architecture.md) — Modular monolith layout, AI service boundary, RBAC matrix, async workflows, security model, and ADRs.
2. [Database Design Documentation](docs/database-design.md) — ERD, table specifications, uploader attribution, audit logging, `pgvector` indexing, and migration policy.
3. [API Conventions](docs/api-conventions.md) — REST & internal FastAPI contracts, Identity Platform JWT verification, validation, error envelopes, and pagination.
4. [Coding Conventions & Design System](docs/conventions.md) — TypeScript/Python rules, security checklist, testing policy, and Tailwind/shadcn UI system.
5. [Development Roadmap](docs/roadmap.md) — Phased implementation plan with strict entry/exit checks.
6. [Local Development Guide](docs/development.md) — Setup, run, migration, rollback, and test commands.

---

## Development Principles

- Build strictly phase by phase; do not advance until the current phase passes its verification gates.
- All schema changes go through versioned migrations in `db/migrations/`.
- Zero secrets or service account keys in frontend bundles or source control.
- All inputs validated server-side; all authorization enforced server-side.
- No mock data in production code paths; keep services independently testable.

---

## Detected Local Environment

| Tool | Version |
| --- | --- |
| Node.js | `v24.14.0` |
| npm | `11.9.0` |
| Python | `3.13.5` |
| Git | `2.52.0` |

Local run commands will be populated during **Phase 1 (Core Scaffolding & Tooling)**.
