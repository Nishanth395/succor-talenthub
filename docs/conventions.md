# Coding Conventions & Design System — Succor TalentHub

## 1. General Engineering Principles

1. **Clarity over cleverness:** prefer explicit, readable modules over premature abstractions.
2. **Strict type safety:** TypeScript `strict: true` (no implicit `any`, avoid unsafe `as` casts); Python type hints enforced with `mypy` or `pyright` on `services/ai`.
3. **Server-side authority:** validate every input and check RBAC permissions on the server; never trust client state or hidden UI controls.
4. **No secrets in code:** zero credentials, private keys, or API tokens in source control or `NEXT_PUBLIC_*` variables.
5. **No mock data in production:** production paths query real Cloud SQL / GCS / AI service endpoints; test fixtures live strictly inside `tests/` and `db/seeds/dev-only/`.
6. **Independent testability:** domain services accept injected dependencies/clients where helpful so business logic can be unit-tested without live cloud services.

---

## 2. TypeScript / Next.js Conventions (`apps/web`)

- **Structure:** each domain under `src/modules/<domain>/` follows:
  - `schemas.ts` — Zod schemas & inferred types
  - `policy.ts` — RBAC authorization helpers for the module
  - `repository.ts` — parameterized DB queries (server-only)
  - `service.ts` — core business logic, transactions, audit emission (server-only)
  - `index.ts` — explicit public API of the module
  - `__tests__/` — unit/integration tests
- **Server boundaries:** add `import "server-only";` at the top of `repository.ts`, `service.ts`, and credentialed `lib/` modules so they can never be bundled into client JS.
- **Naming:**
  - Files & folders: `kebab-case.ts` (components may use `kebab-case.tsx` matching shadcn/ui conventions)
  - React components & TS types/interfaces: `PascalCase`
  - Functions & variables: `camelCase`
  - Constants & enums/codes: `UPPER_SNAKE_CASE`
- **Error handling:** throw typed domain errors (`AppError` subclasses with `code` and HTTP `statusCode`), caught centrally by the API handler wrapper to emit the standard error envelope.
- **Tooling (configured in Phase 1):** ESLint, Prettier, `tsc --noEmit`, Vitest (unit/integration), Playwright (E2E smoke tests).

---

## 3. Python / FastAPI Conventions (`services/ai`)

- **Structure:**
  - `app/api/v1/` — thin FastAPI routers (no heavy business logic)
  - `app/core/` — Pydantic `BaseSettings`, OIDC auth dependency, structured JSON logger
  - `app/schemas/` — Pydantic v2 request/response models (`extra="forbid"`)
  - `app/services/` — resume parsing, chunking, embedding, matching logic
  - `tests/` — `pytest` unit and contract tests
- **Naming:** `snake_case` for modules/functions/variables, `PascalCase` for classes/Pydantic models, `UPPER_SNAKE_CASE` for constants.
- **Async hygiene:** never run blocking PDF/DOCX parsing directly on the event loop; offload CPU-bound parsing to a worker threadpool (`run_in_threadpool`) or bounded process executor.
- **Tooling (configured in Phase 1):** `ruff` (lint + format), `mypy` (type check), `pytest` (tests).

---

## 4. Reusable Design System (Tailwind CSS + shadcn/ui)

Establish design tokens **once** in `apps/web/src/styles/` and build all feature screens by composing shared components — never duplicating one-off tables, badges, or dialogs.

### Visual Direction
- Clean, neutral, high-density enterprise SaaS workspace tailored for recruiters and hiring managers working long sessions.
- **No official brand palette yet:** start with a crisp neutral grayscale foundation (neutral backgrounds, high-contrast ink, subtle borders, accessible focus rings) implemented strictly through CSS custom properties / Tailwind design tokens (`--background`, `--foreground`, `--primary`, `--muted`, `--border`, `--ring`, `--status-*`).
- When the official Succor Technology Services brand colors are supplied, update only the semantic token definitions in `apps/web/src/styles/globals.css` — zero component rewrites required.
- Semantic status tokens mapped consistently across the app:
  - **Neutral / Draft:** slate
  - **Active / Open / Processed:** emerald / teal
  - **In Progress / Parsing / Pending:** amber
  - **Attention / Urgent / Error / Failed:** rose / red
  - **Info / Interview / Submitted:** blue / indigo

### Typography & Spacing
- Font pairing: clean sans-serif UI font (e.g., `Inter`) + monospace (`JetBrains Mono`) strictly for job codes, hashes, IDs, and timestamps where alignment helps.
- Base spacing scale: 4px grid (Tailwind default); consistent page padding, card padding, and form field gaps.
- Accessible contrast (minimum WCAG 2.1 AA), visible focus rings, keyboard-navigable dialogs/dropdowns/tables.

### Shared Component Inventory (`apps/web/src/components/shared/`)
Planned core primitives (built on top of shadcn/ui):
- `AppShell` — role-aware sidebar navigation, top bar (global search trigger, notifications, user menu).
- `PageHeader` — title, breadcrumb, description, primary/secondary actions.
- `DataTable` — server-paginated table with sorting, filter toolbar, column visibility, loading skeletons, and empty/error states.
- `StatusBadge` — unified badge mapping for candidate, resume parse, job, pipeline, offer, and integration statuses.
- `ConfirmDialog` — safe confirmation modal for destructive/archival actions.
- `FileDropzone` — validated direct-to-GCS resume uploader with progress, retry, and MIME/size feedback.
- `AttributionTimeline` — reusable audit/resume-history timeline showing actor, timestamp, channel, and event metadata.
- `RoleGate` — UX-only conditional renderer matching server permissions (never replaces server checks).

---

## 5. Testing Standards

| Test Type | Tool | Required Coverage |
| --- | --- | --- |
| Business logic & RBAC unit tests | Vitest / pytest | Every module policy (`RECRUITER`, `MANAGER`, `HR`, `ACCOUNT_TEAM`, `SUPER_ADMIN`), validation schemas, state transitions |
| Database integration tests | Vitest + test Postgres (`pgvector`) | Migrations up cleanly, unique/FK constraints, deduplication, audit immutability, cursor pagination |
| AI contract & parsing tests | pytest + sample fixture PDF/DOCX | Schema validation, malformed/oversized file rejection, OIDC guard rejection |
| End-to-end critical flows | Playwright | Login, upload resume + verify attribution, search candidate, submit to job, role-denial checks |

Every PR/phase exit check must pass: lint, format check, typecheck, automated tests, and build.

---

## 6. Security Checklist (Every Feature PR)

- [ ] Inputs validated with Zod (TS) or Pydantic (Python).
- [ ] Server-side `authorize()` enforced for every route handler and server action.
- [ ] Sensitive financial/HR fields stripped from unauthorized role responses.
- [ ] Zero raw SQL string concatenation.
- [ ] Zero secrets in logs, errors, or client bundles.
- [ ] State changes and resume downloads recorded in `audit_logs`.
- [ ] File uploads validate size, MIME type, and never expose public GCS URLs.
