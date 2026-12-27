-- =============================================================================
-- Phase D6: Intelligent Job Alerts & Human-Reviewed Requirement Intake
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0013 and all existing data.
-- Reuses existing `jobs`, `job_skills`, `job_assignments`, `candidates`,
-- `accounts`, `users`, `notifications` (JOB_ALERT), `automation_runs`,
-- and `organization_settings`.
-- Zero second scoring algorithm: reuses Phase C `evaluateCandidateMatch()`.

-- 1. Immutable job requirement version snapshots (fingerprint-gated)
CREATE TABLE IF NOT EXISTS "job_requirement_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "version_number" integer NOT NULL,
  "requirement_fingerprint" text NOT NULL,
  "snapshot" jsonb NOT NULL,
  "change_summary" text,
  "created_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "job_req_versions_unique_job_ver" UNIQUE ("job_id", "version_number"),
  CONSTRAINT "job_req_versions_num_check" CHECK ("version_number" >= 1),
  CONSTRAINT "job_req_versions_fp_len_check" CHECK (char_length("requirement_fingerprint") = 64)
);

CREATE INDEX IF NOT EXISTS "idx_job_req_versions_job_fp"
  ON "job_requirement_versions" ("job_id", "requirement_fingerprint");

-- 1b. Durable completion ledger for requirement version evaluations.
-- Keeps `job_requirement_versions` strictly append-only (SELECT, INSERT only)
-- while ensuring failed or interrupted evaluations remain retryable.
CREATE TABLE IF NOT EXISTS "job_requirement_evaluations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "requirement_version_id" uuid NOT NULL UNIQUE REFERENCES "public"."job_requirement_versions"("id") ON DELETE restrict,
  "status" text DEFAULT 'COMPLETED' NOT NULL,
  "alerts_created" integer DEFAULT 0 NOT NULL,
  "unassigned_escalations" integer DEFAULT 0 NOT NULL,
  "automation_run_id" uuid REFERENCES "public"."automation_runs"("id") ON DELETE set null,
  "evaluated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "job_req_evals_status_check" CHECK ("status" IN ('COMPLETED')),
  CONSTRAINT "job_req_evals_counts_check" CHECK (
    "alerts_created" >= 0 AND "unassigned_escalations" >= 0
  )
);

CREATE INDEX IF NOT EXISTS "idx_job_req_evals_job_evaluated"
  ON "job_requirement_evaluations" ("job_id", "evaluated_at" DESC);

-- 2. Deduplicated intelligent job alert ledger (explainable, human-reviewable)
CREATE TABLE IF NOT EXISTS "job_requirement_alerts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "requirement_version_id" uuid NOT NULL REFERENCES "public"."job_requirement_versions"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "recipient_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "overall_score" numeric(5, 2) NOT NULL,
  "evaluability_coverage" numeric(5, 2) NOT NULL,
  "confidence_level" text NOT NULL,
  "matched_skills" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "missing_skills" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "explanation_summary" text NOT NULL,
  "status" text DEFAULT 'SENT_IN_APP' NOT NULL,
  "dismiss_reason" text,
  "reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "notification_id" uuid REFERENCES "public"."notifications"("id") ON DELETE set null,
  "automation_run_id" uuid REFERENCES "public"."automation_runs"("id") ON DELETE set null,
  "idempotency_key" text NOT NULL UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "job_req_alerts_unique_match" UNIQUE (
    "job_id",
    "requirement_version_id",
    "candidate_id",
    "recipient_user_id"
  ),
  CONSTRAINT "job_req_alerts_score_check" CHECK ("overall_score" >= 0 AND "overall_score" <= 100),
  CONSTRAINT "job_req_alerts_coverage_check" CHECK (
    "evaluability_coverage" >= 0 AND "evaluability_coverage" <= 100
  ),
  CONSTRAINT "job_req_alerts_confidence_check" CHECK (
    "confidence_level" IN ('HIGH', 'MEDIUM', 'LOW')
  ),
  CONSTRAINT "job_req_alerts_status_check" CHECK (
    "status" IN ('PENDING', 'SENT_IN_APP', 'REVIEWED', 'DISMISSED')
  )
);

CREATE INDEX IF NOT EXISTS "idx_job_req_alerts_recipient_status"
  ON "job_requirement_alerts" ("recipient_user_id", "status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_job_req_alerts_job_version"
  ON "job_requirement_alerts" ("job_id", "requirement_version_id");

-- 3. Untrusted requirement intake staging (mandatory human approval before activating a job)
CREATE TABLE IF NOT EXISTS "job_requirement_intakes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "source_type" text NOT NULL,
  "source_message_id" text UNIQUE,
  "sender_email" text,
  "account_id" uuid REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "raw_text" text NOT NULL,
  "extracted_title" text NOT NULL,
  "extracted_skills" text[] DEFAULT ARRAY[]::text[] NOT NULL,
  "extracted_location" text,
  "extracted_min_exp" numeric(4, 1),
  "extracted_max_exp" numeric(4, 1),
  "extracted_work_mode" text,
  "extracted_employment_type" text,
  "intake_fingerprint" text NOT NULL,
  "duplicate_of_job_id" uuid REFERENCES "public"."jobs"("id") ON DELETE set null,
  "status" text DEFAULT 'PENDING_REVIEW' NOT NULL,
  "review_notes" text,
  "submitted_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "created_job_id" uuid REFERENCES "public"."jobs"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "job_req_intakes_source_check" CHECK (
    "source_type" IN ('MANUAL', 'PASTE', 'API', 'OAUTH_EMAIL', 'PORTAL_FEED')
  ),
  CONSTRAINT "job_req_intakes_status_check" CHECK (
    "status" IN ('PENDING_REVIEW', 'APPROVED', 'REJECTED', 'DUPLICATE')
  ),
  CONSTRAINT "job_req_intakes_fp_len_check" CHECK (char_length("intake_fingerprint") = 64),
  CONSTRAINT "job_req_intakes_raw_len_check" CHECK (char_length("raw_text") <= 20000)
);

CREATE INDEX IF NOT EXISTS "idx_job_req_intakes_status_created"
  ON "job_requirement_intakes" ("status", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_job_req_intakes_account_status"
  ON "job_requirement_intakes" ("account_id", "status");
CREATE INDEX IF NOT EXISTS "idx_job_req_intakes_fingerprint"
  ON "job_requirement_intakes" ("intake_fingerprint");

-- 4. Least-privilege runtime grants (protect immutable version & audit records)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT ON TABLE "job_requirement_versions" TO talenthub_app;
    REVOKE UPDATE, DELETE ON TABLE "job_requirement_versions" FROM talenthub_app;

    GRANT SELECT, INSERT ON TABLE "job_requirement_evaluations" TO talenthub_app;
    REVOKE UPDATE, DELETE ON TABLE "job_requirement_evaluations" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "job_requirement_alerts" TO talenthub_app;
    REVOKE DELETE ON TABLE "job_requirement_alerts" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "job_requirement_intakes" TO talenthub_app;
    REVOKE DELETE ON TABLE "job_requirement_intakes" FROM talenthub_app;
  END IF;
END $$;

-- 5. Seed configurable default job alert matching policy
INSERT INTO "organization_settings" ("key", "value")
VALUES (
  'job_alert_policy',
  '{"minScoreThreshold":60,"minCoverageThreshold":30,"maxMatchesPerJob":10,"notifyUnassignedManager":true,"timezone":"Asia/Kolkata"}'::jsonb
)
ON CONFLICT ("key") DO NOTHING;
