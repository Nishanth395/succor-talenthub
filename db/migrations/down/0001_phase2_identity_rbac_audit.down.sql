-- Rollback for 0001_phase2_identity_rbac_audit.sql
-- Safe for isolated local development rollback testing ONLY.
-- Never run against staging, production, or shared cloudsql_dev databases.

DROP TABLE IF EXISTS "audit_logs";
DROP TABLE IF EXISTS "user_roles";
DROP TABLE IF EXISTS "users";
DROP TABLE IF EXISTS "roles";
