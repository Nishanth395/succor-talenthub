-- Rollback script for 0003_phase5_accounts_jobs_pipeline.sql
-- FOR ISOLATED LOCAL ROLLBACK-TEST ONLY. Never run against staging/production.

DROP TABLE IF EXISTS "interviews";
DROP TABLE IF EXISTS "pipeline_events";
DROP TABLE IF EXISTS "submissions";
DROP TABLE IF EXISTS "pipeline_stages";
DROP TABLE IF EXISTS "job_assignments";
DROP TABLE IF EXISTS "job_skills";
DROP TABLE IF EXISTS "jobs";
DROP TABLE IF EXISTS "account_commercial_terms";
DROP TABLE IF EXISTS "account_team_memberships";
DROP TABLE IF EXISTS "account_contacts";
DROP TABLE IF EXISTS "accounts";
DROP SEQUENCE IF EXISTS "job_code_seq";
DROP SEQUENCE IF EXISTS "account_code_seq";
