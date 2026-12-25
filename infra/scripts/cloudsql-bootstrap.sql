-- =============================================================================
-- Cloud SQL PostgreSQL 16 Bootstrap Script (MANUAL ADMIN EXECUTION ONLY)
-- =============================================================================
-- Target (intended identifiers — verify availability before provisioning):
--   Environment:       cloudsql_dev
--   Instance:          succor-talenthub-dev (PostgreSQL 16, region: asia-south1)
--   Database:          talenthub_dev
--   Migration user:    talenthub_migrator (DDL / schema owner)
--   Application user:  talenthub_app      (DML only, NO schema changes,
--                                          INSERT/SELECT only on audit_logs)
--
-- NEVER commit real passwords. Create users first with passwords stored in
-- Google Secret Manager, then run this script connected to `talenthub_dev` as
-- `postgres` (cloudsqlsuperuser).
--
-- Safe to re-run (idempotent grants).
-- =============================================================================

-- 1. Required extensions (must be installed by cloudsqlsuperuser)
CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

-- 2. Lock down schema `public` so runtime users cannot create/alter tables
REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- 3. Grant DDL rights exclusively to the migration role
GRANT USAGE, CREATE ON SCHEMA public TO talenthub_migrator;
GRANT ALL PRIVILEGES ON DATABASE talenthub_dev TO talenthub_migrator;

-- 4. Grant least-privilege DML rights to the runtime application role
GRANT CONNECT ON DATABASE talenthub_dev TO talenthub_app;
GRANT USAGE ON SCHEMA public TO talenthub_app;
REVOKE CREATE ON SCHEMA public FROM talenthub_app;

-- Default privileges for tables/sequences created later by `talenthub_migrator`
ALTER DEFAULT PRIVILEGES FOR ROLE talenthub_migrator IN SCHEMA public
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO talenthub_app;
ALTER DEFAULT PRIVILEGES FOR ROLE talenthub_migrator IN SCHEMA public
  GRANT USAGE, SELECT ON SEQUENCES TO talenthub_app;

-- 5. Enforce append-only immutability on `audit_logs` (run AFTER 0001 migration!)
DO $$
BEGIN
  IF to_regclass('public.audit_logs') IS NOT NULL THEN
    REVOKE UPDATE, DELETE, TRUNCATE ON TABLE public.audit_logs FROM talenthub_app;
    GRANT SELECT, INSERT ON TABLE public.audit_logs TO talenthub_app;
  END IF;
END $$;

-- 6. Prevent runtime user from mutating migration tracking history
DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NOT NULL THEN
    REVOKE ALL ON TABLE public.schema_migrations FROM talenthub_app;
    GRANT SELECT ON TABLE public.schema_migrations TO talenthub_app;
  END IF;
END $$;
