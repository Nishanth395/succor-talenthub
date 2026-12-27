-- =============================================================================
-- Phase C: Intelligent Search, Matching Explainability & Human Review Records
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0007 and all existing data.
-- Never duplicates candidates or resumes; stores auditable human review
-- decisions over deterministic + AI-assisted match recommendations.

CREATE TABLE IF NOT EXISTS "candidate_match_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid REFERENCES "public"."jobs"("id") ON DELETE set null,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "resume_version_id" uuid REFERENCES "public"."resume_versions"("id") ON DELETE set null,
  "overall_score" numeric(5, 2),
  "evaluability_coverage" numeric(5, 2) NOT NULL DEFAULT 0,
  "scoring_weights" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "score_breakdown" jsonb NOT NULL DEFAULT '{}'::jsonb,
  "review_status" text NOT NULL DEFAULT 'PENDING_REVIEW',
  "reviewer_notes" text,
  "explanation_source" text NOT NULL DEFAULT 'DETERMINISTIC',
  "reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "candidate_match_reviews_status_check" CHECK (
    "review_status" IN ('PENDING_REVIEW', 'RELEVANT', 'HOLD', 'NOT_A_FIT', 'NEEDS_INFO')
  ),
  CONSTRAINT "candidate_match_reviews_source_check" CHECK (
    "explanation_source" IN ('DETERMINISTIC', 'AI_ASSISTED')
  ),
  CONSTRAINT "candidate_match_reviews_score_range_check" CHECK (
    "overall_score" IS NULL OR ("overall_score" >= 0 AND "overall_score" <= 100)
  ),
  CONSTRAINT "candidate_match_reviews_coverage_range_check" CHECK (
    "evaluability_coverage" >= 0 AND "evaluability_coverage" <= 100
  )
);

CREATE INDEX IF NOT EXISTS "idx_candidate_match_reviews_job_cand"
  ON "candidate_match_reviews" ("job_id", "candidate_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_candidate_match_reviews_status"
  ON "candidate_match_reviews" ("review_status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_candidate_match_reviews_candidate"
  ON "candidate_match_reviews" ("candidate_id", "created_at" DESC);

-- Ensure fast skill lookup for Technology Resource Inventory (reuses candidate_skills)
CREATE INDEX IF NOT EXISTS "idx_skills_lower_name"
  ON "skills" (lower("name"));

-- Enforce append-only review history for the runtime application role when present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT ON TABLE "candidate_match_reviews" TO talenthub_app;
    REVOKE UPDATE, DELETE ON TABLE "candidate_match_reviews" FROM talenthub_app;
  END IF;
END $$;
