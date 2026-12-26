-- Rollback for 0002_phase4_candidates_resumes.sql
-- Safe for isolated local development rollback testing ONLY.
-- Never run against cloudsql_dev, staging, or production.

ALTER TABLE "candidates" DROP CONSTRAINT IF EXISTS "candidates_current_resume_version_fk";
ALTER TABLE "candidates" DROP CONSTRAINT IF EXISTS "candidates_merged_into_fk";
DROP TABLE IF EXISTS "resume_events";
DROP TABLE IF EXISTS "resume_versions";
DROP TABLE IF EXISTS "candidate_notes";
DROP TABLE IF EXISTS "candidate_skills";
DROP TABLE IF EXISTS "skills";
DROP TABLE IF EXISTS "candidates";
