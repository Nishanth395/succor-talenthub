-- Rollback script for 0007_phase_b_candidate_enrichment.sql
-- FOR ISOLATED LOCAL ROLLBACK-TEST ONLY. Never run against staging/production.

DROP INDEX IF EXISTS "idx_resume_versions_suitability";
ALTER TABLE "resume_versions"
  DROP CONSTRAINT IF EXISTS "resume_versions_suitability_status_check",
  DROP COLUMN IF EXISTS "suitability_reviewed_at",
  DROP COLUMN IF EXISTS "suitability_reviewed_by",
  DROP COLUMN IF EXISTS "suitability_reason",
  DROP COLUMN IF EXISTS "suitability_status";

DROP INDEX IF EXISTS "idx_candidates_created_by";
DROP INDEX IF EXISTS "idx_candidates_experience_years";
DROP INDEX IF EXISTS "idx_candidates_bench_availability";
DROP INDEX IF EXISTS "idx_candidates_employment_preferences_gin";
ALTER TABLE "candidates"
  DROP CONSTRAINT IF EXISTS "candidates_availability_status_check",
  DROP CONSTRAINT IF EXISTS "candidates_employment_preferences_check",
  DROP COLUMN IF EXISTS "bench_notes",
  DROP COLUMN IF EXISTS "bench_start_date",
  DROP COLUMN IF EXISTS "is_bench",
  DROP COLUMN IF EXISTS "availability_status",
  DROP COLUMN IF EXISTS "availability_date",
  DROP COLUMN IF EXISTS "employment_preferences";
