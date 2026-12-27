-- =============================================================================
-- WARNING — DESTRUCTIVE ROLLBACK MIGRATION (Phase D6)
-- =============================================================================
-- Executing this script PERMANENTLY DROPS all Phase D6 tables and data:
--   - job_requirement_evaluations
--   - job_requirement_intakes
--   - job_requirement_alerts
--   - job_requirement_versions
--   - organization_settings entry 'job_alert_policy'
--
-- DO NOT run against populated live/production databases without:
--   1. A verified, restorable database backup taken immediately prior.
--   2. Explicit written authorization from a system owner / Super Admin.
-- =============================================================================

DROP TABLE IF EXISTS "job_requirement_evaluations";
DROP TABLE IF EXISTS "job_requirement_intakes";
DROP TABLE IF EXISTS "job_requirement_alerts";
DROP TABLE IF EXISTS "job_requirement_versions";
DELETE FROM "organization_settings" WHERE "key" = 'job_alert_policy';
