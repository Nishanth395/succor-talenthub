# Operations, Environments & Deployment — Succor TalentHub

Operational blueprint for running **Succor TalentHub** on the approved hybrid architecture:
**Firebase Authentication (identity only) + Google Cloud Run + Cloud SQL PostgreSQL 16 (`asia-south1`) + private Cloud Storage + Cloud Tasks/Scheduler + Vertex AI.**

> **Implementation status:** Phase 1 documentation only. Cloud infrastructure is **not** provisioned yet, and `apps/web` / `services/ai` env schemas still reflect Phase 1 scaffolding until Phase 2 integrates Firebase Auth and `cloudsql_dev` connection handling.

---

## 1. Environments Matrix

| Environment | Identifier | Database Target | Compute | Region | Notes |
| --- | --- | --- | --- | --- | --- |
| Local (offline unit/CI) | `local` | Local `pgvector/pgvector:pg16` (`docker-compose.yml`) or CI service container | Local Node / uvicorn | — | Never uses real candidate data |
| **Development (managed)** | **`cloudsql_dev`** | **Managed Cloud SQL PostgreSQL 16** | Cloud Run (dev) / local via Auth Proxy | **`asia-south1`** | Approved shared dev DB target; `rollback-test` must be blocked |
| Staging | `staging` | Managed Cloud SQL PostgreSQL 16 (isolated instance) | Cloud Run (staging) | `asia-south1` | Mirrors prod IAM, fail-closed auth, TLS, secrets |
| Production | `production` | Managed Cloud SQL PostgreSQL 16 (HA + PITR) | Cloud Run (prod) | `asia-south1` | Strict least privilege, mandatory backups & alerts |

> **Critical gap tracked for Phase 2:** Current `APP_ENV` schemas in `apps/web/src/lib/env.ts` and `services/ai/app/core/config.py` accept `local | development | staging | production` and do **not** yet define `cloudsql_dev`. Phase 2 will introduce `DB_TARGET` (or extend environment identifiers) cleanly alongside Cloud SQL Unix socket URI support.

---

## 2. Cloud SQL PostgreSQL 16 Setup & Connection Strategy (`asia-south1`)

### Database Roles (Least Privilege)
| DB Role | Used By | Privileges |
| --- | --- | --- |
| `postgres` (`cloudsqlsuperuser`) | Manual/Terraform bootstrap only | Create database, install extensions (`pgcrypto`, `citext`, `pg_trgm`, `vector`), create app/migrator roles |
| `talenthub_migrator` | Explicit CI/CD Cloud Run migration Job (`db/scripts/migrate.mjs`) | Schema DDL (`CREATE`, `ALTER`, `DROP`, indexes), owns tables; **never** used by runtime web/AI containers |
| `talenthub_app` | `apps/web` runtime | `SELECT`, `INSERT`, `UPDATE`, `DELETE` on domain tables; **`INSERT`, `SELECT` only** on `audit_logs` (no `UPDATE`/`DELETE`) |
| `talenthub_ai` | `services/ai` runtime | Scoped read/write strictly to parsed resume metadata, embeddings, and read-only search projections |

### Required Extensions
Pre-install as `postgres` / admin role on every empty Cloud SQL PostgreSQL 16 instance (since `talenthub_migrator` / `talenthub_app` normally lack superuser privileges on managed Cloud SQL):
- `pgcrypto`
- `citext`
- `pg_trgm`
- `vector` (`pgvector`)

Verify `db/migrations/0000_phase1_smoke.sql` runs cleanly against `cloudsql_dev` once extensions exist (all statements use `CREATE EXTENSION IF NOT EXISTS` and `CREATE TABLE IF NOT EXISTS`).

### Connection Paths
| Caller | Connection Method | Notes |
| --- | --- | --- |
| Cloud Run (`apps/web`, `services/ai`) | Cloud SQL Unix socket via `--add-cloudsql-instances=<PROJECT>:asia-south1:<INSTANCE>` (or Private IP VPC connector + TLS) | Preferred serverless path; no public IP needed |
| Local dev → `cloudsql_dev` | **Cloud SQL Auth Proxy** (`cloud-sql-proxy <PROJECT>:asia-south1:<INSTANCE> --port 5432`) | IAM-authenticated encrypted tunnel; never whitelist broad `0.0.0.0/0` |
| Migration Job (`db/scripts/migrate.mjs`) | **Direct** Cloud SQL connection (Auth Proxy / Unix socket / Private IP) | **Never** route migrations through transaction-mode PgBouncer — session-level `pg_advisory_lock` requires a single persistent DB session |

> **Unix socket URI compatibility note (Phase 2 fix):** `postgresql://user:pass@/talenthub?host=/cloudsql/<PROJECT>:asia-south1:<INSTANCE>` has an empty `hostname`. Currently `services/ai/app/core/config.py` requires `parsed.hostname`, so Phase 2 must update URI validation in `config.py`, `env.ts`, `drizzle.config.ts`, and `db/scripts/migrate.mjs`.

---

## 3. Cloud Run Deployment Architecture (`asia-south1`)

Two independently deployable container services built via **Cloud Build**, stored in **Artifact Registry** (`asia-south1-docker.pkg.dev/<PROJECT_ID>/talenthub`), and deployed to **Cloud Run**:

| Service | Dockerfile | Port / User | Ingress & Auth | Service Account |
| --- | --- | --- | --- | --- |
| `talenthub-web` (`apps/web`) | `apps/web/Dockerfile` (`node:22.14.0-alpine`, Next.js standalone) | `8080`, non-root `nextjs` (`1001`) | Public HTTPS; user auth via Firebase ID tokens verified server-side | `talenthub-web@<PROJECT>.iam.gserviceaccount.com` |
| `talenthub-ai` (`services/ai`) | `services/ai/Dockerfile` (`python:3.13.5-slim`, `exec uvicorn`) | `8080`, non-root `appuser` (`1001`) | **Private** (`--no-allow-unauthenticated`); Cloud Run IAM + app-level OIDC verification + `AI_ALLOWED_INVOKERS` | `talenthub-ai@<PROJECT>.iam.gserviceaccount.com` |

### Service-to-Service IAM Matrix
- Grant `roles/run.invoker` on `talenthub-ai` **strictly** to:
  - `talenthub-web@<PROJECT>.iam.gserviceaccount.com`
  - `talenthub-tasks-invoker@<PROJECT>.iam.gserviceaccount.com`
- Populate `AI_ALLOWED_INVOKERS` with those exact service account emails (`talenthub-ai` fails closed with HTTP `500 AUTH_MISCONFIGURED` if empty).
- Grant `roles/cloudsql.client` to `talenthub-web`, `talenthub-ai`, and the migration runner SA.
- Grant scoped bucket access (`roles/storage.objectAdmin` or prefix-scoped create/read) on the private resume bucket only to `talenthub-web` (signing/verification) and `talenthub-ai` (read-only object fetch for parsing).
- Grant `roles/aiplatform.user` only to `talenthub-ai` when Vertex AI processing is approved and enabled.
- All containers handle `SIGTERM` cleanly (`services/ai/Dockerfile` uses `exec uvicorn ... --timeout-graceful-shutdown 15`).

---

## 4. Environment Variables & Secrets Inventory

**Rule:** Never commit real credentials or place secrets in `NEXT_PUBLIC_*` variables. In `cloudsql_dev`, `staging`, and `production`, inject secrets exclusively from **Google Secret Manager** at Cloud Run runtime.

| Variable | Scope | Storage | Status in Codebase |
| --- | --- | --- | --- |
| `APP_ENV`, `NODE_ENV`, `LOG_LEVEL` | Web & AI | Env config | Implemented (`cloudsql_dev` target pending Phase 2) |
| `GCP_PROJECT_ID`, `GCP_REGION` (`asia-south1`) | Web & AI | Env config | Implemented |
| `DB_TARGET` (`local` / `cloudsql_dev` / `staging` / `production`) | Web & AI | Env config | Planned (Phase 2) |
| `CLOUD_SQL_INSTANCE_CONNECTION_NAME` | Web, AI, Migrator | Env config | Planned (Phase 2) |
| `DATABASE_URL` | Web, AI, Migrator | **Secret Manager** | Implemented (Unix socket parser fix pending Phase 2) |
| `DATABASE_POOL_MAX` | Web | Env config | Implemented |
| `NEXT_PUBLIC_FIREBASE_API_KEY`, `NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN`, `NEXT_PUBLIC_FIREBASE_PROJECT_ID` | Web Client | Public env config | Planned rename/alias from `NEXT_PUBLIC_IDENTITY_PLATFORM_*` (Phase 2) |
| `FIREBASE_PROJECT_ID` / `FIREBASE_CLIENT_EMAIL` / ADC | Web Server (`firebase-admin`) | ADC on Cloud Run (preferred) or Secret Manager | Planned (Phase 2) |
| `GCS_RESUMES_BUCKET`, `GCS_SIGNED_URL_TTL_SECONDS` | Web (and AI read) | Env config | Validated in `env.ts`; storage client pending Phase 3 |
| `AI_SERVICE_URL`, `AI_SERVICE_AUDIENCE` | Web & AI | Env config (HTTPS, non-localhost in staging/prod) | Implemented |
| `AI_SERVICE_AUTH_REQUIRED` | Web & AI | Env config (`true` mandatory in staging/prod) | Implemented |
| `AI_ALLOWED_INVOKERS` | AI | Env config (non-empty allowlist required) | Implemented |
| `AI_LLM_PROVIDER`, `AI_LLM_MODEL`, `AI_LLM_LOCATION` | AI | Env config | Implemented (`gemini-3.8-flash` proposed; verify `asia-south1` availability) |
| `AI_EMBEDDING_PROVIDER`, `AI_EMBEDDING_MODEL`, `AI_EMBEDDING_DIMENSIONS`, `AI_EMBEDDING_LOCATION` | AI | Env config (no hardcoded model) | Implemented |
| `AI_ALLOW_DOCUMENT_PROCESSING` | AI | Env config (`false` default compliance gate) | Implemented |
| `CLOUD_TASKS_*`, `INTERNAL_TASK_HANDLER_AUDIENCE` | Web | Env config | Template only; handler pending Phase 3 |
| `GOOGLE_OAUTH_CLIENT_ID`, `GOOGLE_OAUTH_CLIENT_SECRET`, `MS_GRAPH_*` | Web | **Secret Manager** | Template only; pending Phase 7 |
| `OAUTH_TOKEN_KMS_KEY_NAME` | Web | Env config + Cloud KMS | Template only; pending Phase 7 |

---

## 5. Migration & Recovery Procedures

### Standard Migration Workflow (Never Auto-Run on Startup)
1. Author schema change in `apps/web/src/lib/db/schema.ts`.
2. Generate SQL via `npm run db:generate` (or `drizzle-kit generate --custom` for extensions/grants/HNSW/triggers).
3. Manually review the generated `.sql` file, `db/migrations/meta/_journal.json`, and paired `db/migrations/down/<name>.down.sql`.
4. Run `npm run db:check` and test `apply -> rollback -> reapply` on an isolated `local` DB (`npm run db:rollback:test`).
5. **Before migrating `cloudsql_dev`, `staging`, or `production`:** confirm an automated/on-demand Cloud SQL backup exists.
6. Run `npm run db:migrate` as a dedicated Cloud Run Job using `talenthub_migrator` **before** rolling out new application revisions.
7. Confirm clean state with `npm run db:status`.

### Drift & Failure Handling
- **Checksum drift error:** Never edit an already-applied `.sql` file. Restore the committed file or write a new forward compensating migration.
- **Partial failure:** Each migration executes inside a transaction; PostgreSQL rolls back failed DDL automatically. Inspect the error, fix in a new migration (if not yet applied), and re-run.
- **Advisory lock safety:** Single `pg.Client` holds `pg_advisory_lock` across the run and releases it in `finally`. If a runner crashes mid-flight, connection termination automatically releases the session lock.
- **`rollback-test` guard:** Never run `npm run db:rollback:test` against `staging`, `production`, or shared `cloudsql_dev` databases (guard extension for `cloudsql_dev` / `staging` planned in Phase 2).

### Backup, Point-in-Time Recovery (PITR) & Restore Drill
- Enable **automated daily backups** and **binary/WAL Point-in-Time Recovery (PITR)** on Cloud SQL (7-day+ retention in `staging`, 30-day+ in `production`).
- Enable **Object Versioning** and soft-delete protection on the private Cloud Storage resume bucket so accidental deletes remain recoverable.
- For DB recovery:
  1. Restore backup / PITR timestamp to a **new** Cloud SQL instance (never overwrite production in place).
  2. Validate row counts, `schema_migrations`, and recent `audit_logs`.
  3. Switch `DATABASE_URL` secret version and redeploy/route traffic after stakeholder sign-off.
  4. Document incident timeline and run post-incident verification against `audit_logs` and GCS object checksums.

### Rollback Strategy for Application Releases
- Cloud Run retains immutable previous revisions — instant traffic rollback via `gcloud run services update-traffic` if a release misbehaves.
- Because schema changes follow **expand-and-contract**, the previous application revision remains compatible with the newly migrated schema while rolling back traffic.
