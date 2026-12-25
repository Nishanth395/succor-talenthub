# Cloud Run & Cloud SQL Target Identifiers (`cloudsql_dev`)

> Provisioning status: **Not yet provisioned.** Do not create paid GCP resources until explicitly approved.

## Intended Development Identifiers

| Setting | Value |
| --- | --- |
| Environment identifier (`DB_TARGET`) | `cloudsql_dev` |
| Region (`GCP_REGION`) | `asia-south1` |
| Cloud SQL instance target name | `succor-talenthub-dev` |
| PostgreSQL version | `16` (`pgvector` enabled) |
| Database name | `talenthub_dev` |
| Runtime DB user (least privilege, no DDL) | `talenthub_app` |
| Migration DB user (DDL owner) | `talenthub_migrator` |
| Secret Manager secrets | `talenthub-dev-database-url` (app), `talenthub-dev-migration-database-url` (migrator) |

## Manual Provisioning Checklist (When Approved)

1. Verify instance name availability (`succor-talenthub-dev`) in `asia-south1`.
2. Provision Cloud SQL PostgreSQL 16 with automated daily backups and PITR enabled.
3. Create database `talenthub_dev` and roles `talenthub_migrator` and `talenthub_app` (store passwords directly in Secret Manager; never commit).
4. Run [cloudsql-bootstrap.sql](../scripts/cloudsql-bootstrap.sql) as `postgres` (`cloudsqlsuperuser`) to install extensions and revoke DDL from `talenthub_app`.
5. Run explicit migrations via Cloud SQL Auth Proxy (never through transaction-mode PgBouncer):
   ```powershell
   cloud-sql-proxy <PROJECT_ID>:asia-south1:succor-talenthub-dev --port 5433
   $env:DB_TARGET="cloudsql_dev"
   $env:MIGRATION_DATABASE_URL="postgresql://talenthub_migrator:<SECRET>@127.0.0.1:5433/talenthub_dev?sslmode=require"
   npm run db:migrate
   npm run db:status
   ```
   *(Use port `5433` locally so you never touch any pre-existing Windows PostgreSQL 14 service on `5432`.)*
6. Seed canonical roles: execute `db/seeds/reference/roles.sql` as `talenthub_migrator`.
7. Re-run steps 5–6 of [cloudsql-bootstrap.sql](../scripts/cloudsql-bootstrap.sql) to lock down `audit_logs` (append-only for `talenthub_app`) and `schema_migrations` (`SELECT` only for `talenthub_app`).
8. Attach Cloud SQL instance to Cloud Run via `--add-cloudsql-instances=<PROJECT_ID>:asia-south1:succor-talenthub-dev` and inject `DATABASE_URL` from Secret Manager using the Unix socket format:
   ```text
   postgresql://talenthub_app:<SECRET>@/talenthub_dev?host=/cloudsql/<PROJECT_ID>:asia-south1:succor-talenthub-dev
   ```
