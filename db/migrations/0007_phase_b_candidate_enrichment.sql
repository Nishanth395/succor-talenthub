-- =============================================================================
-- Phase B: Candidate Enrichment, Bench Management & Resume Suitability
-- =============================================================================
-- Forward-only additive migration reviewed manually before commit.
-- Preserves 0000–0006 and all existing candidate/resume records untouched.
-- Never deletes unsuitable resumes; retains permanent uploader attribution.

-- 1. Candidate enrichment: employment preferences (separate from work_authorization),
--    availability, and bench resource management.
ALTER TABLE "candidates"
  ADD COLUMN IF NOT EXISTS "employment_preferences" text[] DEFAULT '{}'::text[] NOT NULL,
  ADD COLUMN IF NOT EXISTS "availability_date" date,
  ADD COLUMN IF NOT EXISTS "availability_status" text DEFAULT 'UNKNOWN' NOT NULL,
  ADD COLUMN IF NOT EXISTS "is_bench" boolean DEFAULT false NOT NULL,
  ADD COLUMN IF NOT EXISTS "bench_start_date" date,
  ADD COLUMN IF NOT EXISTS "bench_notes" text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'candidates_employment_preferences_check'
  ) THEN
    ALTER TABLE "candidates"
      ADD CONSTRAINT "candidates_employment_preferences_check"
      CHECK ("employment_preferences" <@ ARRAY['C2C', 'W2', 'FULL_TIME', '1099']::text[]);
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'candidates_availability_status_check'
  ) THEN
    ALTER TABLE "candidates"
      ADD CONSTRAINT "candidates_availability_status_check"
      CHECK (
        "availability_status" IN (
          'IMMEDIATE',
          'WITHIN_15_DAYS',
          'WITHIN_30_DAYS',
          'WITHIN_60_DAYS',
          'NOT_AVAILABLE',
          'UNKNOWN'
        )
      );
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_candidates_employment_preferences_gin"
  ON "candidates" USING gin ("employment_preferences");

CREATE INDEX IF NOT EXISTS "idx_candidates_bench_availability"
  ON "candidates" ("is_bench", "availability_status", "availability_date")
  WHERE "deleted_at" IS NULL AND "is_bench" = true;

CREATE INDEX IF NOT EXISTS "idx_candidates_experience_years"
  ON "candidates" ("total_experience_years")
  WHERE "deleted_at" IS NULL AND "total_experience_years" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_candidates_created_by"
  ON "candidates" ("created_by", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;

-- 2. Resume suitability classification (strictly separate from job submissions).
ALTER TABLE "resume_versions"
  ADD COLUMN IF NOT EXISTS "suitability_status" text DEFAULT 'UNREVIEWED' NOT NULL,
  ADD COLUMN IF NOT EXISTS "suitability_reason" text,
  ADD COLUMN IF NOT EXISTS "suitability_reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  ADD COLUMN IF NOT EXISTS "suitability_reviewed_at" timestamp with time zone;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'resume_versions_suitability_status_check'
  ) THEN
    ALTER TABLE "resume_versions"
      ADD CONSTRAINT "resume_versions_suitability_status_check"
      CHECK ("suitability_status" IN ('UNREVIEWED', 'SUITABLE', 'UNSUITABLE', 'HOLD'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS "idx_resume_versions_suitability"
  ON "resume_versions" ("suitability_status", "uploaded_at" DESC);

-- 3. Extend immutable resume_events allowed types to record suitability reviews.
ALTER TABLE "resume_events" DROP CONSTRAINT IF EXISTS "resume_events_type_check";
ALTER TABLE "resume_events"
  ADD CONSTRAINT "resume_events_type_check" CHECK (
    "event_type" IN (
      'UPLOAD_INITIATED',
      'UPLOAD_COMPLETED',
      'PARSE_STARTED',
      'PARSE_SUCCEEDED',
      'PARSE_FAILED',
      'LINKED_TO_CANDIDATE',
      'DOWNLOAD_URL_ISSUED',
      'MARKED_CURRENT',
      'DUPLICATE_DETECTED',
      'TRANSFERRED_ON_MERGE',
      'SUITABILITY_REVIEWED'
    )
  );
