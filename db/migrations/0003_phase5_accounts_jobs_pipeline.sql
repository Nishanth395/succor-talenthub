-- =============================================================================
-- Phase 5: Accounts, Jobs & Recruitment Pipeline Schema
-- =============================================================================
-- Forward-only migration reviewed manually before commit.
-- Preserves 0000_phase1_smoke.sql, 0001_phase2_identity_rbac_audit.sql,
-- and 0002_phase4_candidates_resumes.sql untouched.
-- Compatible with Cloud SQL PostgreSQL 16 & 18 (`pgcrypto`, `pg_trgm` installed).

CREATE SEQUENCE IF NOT EXISTS "account_code_seq" START WITH 1 INCREMENT BY 1;
CREATE SEQUENCE IF NOT EXISTS "job_code_seq" START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "accounts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_code" text NOT NULL,
  "name" text NOT NULL,
  "industry" text,
  "website" text,
  "status" text DEFAULT 'ACTIVE' NOT NULL,
  "primary_owner_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "accounts_account_code_unique" UNIQUE ("account_code"),
  CONSTRAINT "accounts_status_check" CHECK ("status" IN ('PROSPECT', 'ACTIVE', 'ON_HOLD', 'INACTIVE'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_accounts_name_active"
  ON "accounts" (lower("name"))
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_accounts_status_updated"
  ON "accounts" ("status", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_accounts_name_trgm"
  ON "accounts" USING gin ("name" gin_trgm_ops);

CREATE TABLE IF NOT EXISTS "account_contacts" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "full_name" text NOT NULL,
  "email" text,
  "phone_e164" text,
  "title" text,
  "is_primary" boolean DEFAULT false NOT NULL,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_account_contacts_primary_active"
  ON "account_contacts" ("account_id")
  WHERE "is_primary" = true AND "is_active" = true;

CREATE INDEX IF NOT EXISTS "idx_account_contacts_account"
  ON "account_contacts" ("account_id")
  WHERE "is_active" = true;

CREATE TABLE IF NOT EXISTS "account_team_memberships" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "membership_role" text DEFAULT 'ACCOUNT_MANAGER' NOT NULL,
  "can_view_commercial" boolean DEFAULT false NOT NULL,
  "can_edit_commercial" boolean DEFAULT false NOT NULL,
  "assigned_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "ended_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "ended_at" timestamp with time zone,
  CONSTRAINT "account_team_memberships_role_check" CHECK (
    "membership_role" IN ('ACCOUNT_OWNER', 'ACCOUNT_MANAGER', 'DELIVERY_PARTNER')
  ),
  CONSTRAINT "account_team_memberships_commercial_edit_requires_view" CHECK (
    NOT "can_edit_commercial" OR "can_view_commercial"
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_account_team_memberships_active"
  ON "account_team_memberships" ("account_id", "user_id")
  WHERE "ended_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_account_team_memberships_user_active"
  ON "account_team_memberships" ("user_id")
  WHERE "ended_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_account_team_memberships_account_active"
  ON "account_team_memberships" ("account_id")
  WHERE "ended_at" IS NULL;

CREATE TABLE IF NOT EXISTS "account_commercial_terms" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "currency" char(3) NOT NULL,
  "default_bill_rate_min" numeric(12, 2),
  "default_bill_rate_max" numeric(12, 2),
  "payment_terms_days" integer,
  "markup_percent" numeric(5, 2),
  "contract_reference" text,
  "effective_from" date NOT NULL,
  "effective_to" date,
  "notes" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "account_commercial_rates_non_negative" CHECK (
    ("default_bill_rate_min" IS NULL OR "default_bill_rate_min" >= 0) AND
    ("default_bill_rate_max" IS NULL OR "default_bill_rate_max" >= 0)
  ),
  CONSTRAINT "account_commercial_rate_range" CHECK (
    "default_bill_rate_min" IS NULL OR "default_bill_rate_max" IS NULL OR "default_bill_rate_max" >= "default_bill_rate_min"
  ),
  CONSTRAINT "account_commercial_payment_terms_check" CHECK (
    "payment_terms_days" IS NULL OR ("payment_terms_days" >= 0 AND "payment_terms_days" <= 365)
  ),
  CONSTRAINT "account_commercial_markup_check" CHECK (
    "markup_percent" IS NULL OR ("markup_percent" >= 0 AND "markup_percent" <= 500)
  ),
  CONSTRAINT "account_commercial_effective_dates" CHECK (
    "effective_to" IS NULL OR "effective_to" >= "effective_from"
  )
);

CREATE INDEX IF NOT EXISTS "idx_account_commercial_terms_account"
  ON "account_commercial_terms" ("account_id", "is_active", "effective_from" DESC);

CREATE TABLE IF NOT EXISTS "jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_code" text NOT NULL,
  "account_id" uuid NOT NULL REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "hiring_contact_id" uuid REFERENCES "public"."account_contacts"("id") ON DELETE set null,
  "title" text NOT NULL,
  "description" text NOT NULL,
  "location_city" text,
  "location_country" text,
  "work_mode" text DEFAULT 'HYBRID' NOT NULL,
  "employment_type" text DEFAULT 'FULL_TIME' NOT NULL,
  "openings_count" integer DEFAULT 1 NOT NULL,
  "min_experience_years" numeric(4, 1),
  "max_experience_years" numeric(4, 1),
  "bill_rate_min" numeric(12, 2),
  "bill_rate_max" numeric(12, 2),
  "rate_currency" char(3),
  "priority" text DEFAULT 'MEDIUM' NOT NULL,
  "status" text DEFAULT 'OPEN' NOT NULL,
  "target_start_date" date,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "jobs_job_code_unique" UNIQUE ("job_code"),
  CONSTRAINT "jobs_work_mode_check" CHECK ("work_mode" IN ('ONSITE', 'HYBRID', 'REMOTE')),
  CONSTRAINT "jobs_employment_type_check" CHECK ("employment_type" IN ('FULL_TIME', 'CONTRACT', 'CONTRACT_TO_HIRE')),
  CONSTRAINT "jobs_openings_positive" CHECK ("openings_count" > 0),
  CONSTRAINT "jobs_experience_range" CHECK (
    ("min_experience_years" IS NULL OR "min_experience_years" >= 0) AND
    ("max_experience_years" IS NULL OR "max_experience_years" >= 0) AND
    ("min_experience_years" IS NULL OR "max_experience_years" IS NULL OR "max_experience_years" >= "min_experience_years")
  ),
  CONSTRAINT "jobs_bill_rate_range" CHECK (
    ("bill_rate_min" IS NULL OR "bill_rate_min" >= 0) AND
    ("bill_rate_max" IS NULL OR "bill_rate_max" >= 0) AND
    ("bill_rate_min" IS NULL OR "bill_rate_max" IS NULL OR "bill_rate_max" >= "bill_rate_min")
  ),
  CONSTRAINT "jobs_priority_check" CHECK ("priority" IN ('LOW', 'MEDIUM', 'HIGH', 'URGENT')),
  CONSTRAINT "jobs_status_check" CHECK ("status" IN ('DRAFT', 'OPEN', 'ON_HOLD', 'FILLED', 'CLOSED', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS "idx_jobs_account_status"
  ON "jobs" ("account_id", "status")
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_jobs_status_updated"
  ON "jobs" ("status", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_jobs_title_trgm"
  ON "jobs" USING gin ("title" gin_trgm_ops);

CREATE TABLE IF NOT EXISTS "job_skills" (
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE cascade,
  "skill_id" uuid NOT NULL REFERENCES "public"."skills"("id") ON DELETE restrict,
  "is_required" boolean DEFAULT true NOT NULL,
  "min_years" numeric(4, 1),
  "priority_weight" smallint DEFAULT 1 NOT NULL,
  CONSTRAINT "job_skills_pk" PRIMARY KEY ("job_id", "skill_id"),
  CONSTRAINT "job_skills_min_years_non_negative" CHECK ("min_years" IS NULL OR "min_years" >= 0),
  CONSTRAINT "job_skills_weight_range" CHECK ("priority_weight" >= 1 AND "priority_weight" <= 5)
);

CREATE TABLE IF NOT EXISTS "job_assignments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "assignment_role" text DEFAULT 'PRIMARY' NOT NULL,
  "assigned_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
  "unassigned_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "unassigned_at" timestamp with time zone,
  "reason" text,
  CONSTRAINT "job_assignments_role_check" CHECK ("assignment_role" IN ('PRIMARY', 'SUPPORT'))
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_job_assignments_active"
  ON "job_assignments" ("job_id", "user_id")
  WHERE "unassigned_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_job_assignments_user_active"
  ON "job_assignments" ("user_id", "unassigned_at");

CREATE INDEX IF NOT EXISTS "idx_job_assignments_job_active"
  ON "job_assignments" ("job_id")
  WHERE "unassigned_at" IS NULL;

CREATE TABLE IF NOT EXISTS "pipeline_stages" (
  "id" smallserial PRIMARY KEY NOT NULL,
  "code" text NOT NULL,
  "display_name" text NOT NULL,
  "sort_order" smallint NOT NULL,
  "is_terminal" boolean DEFAULT false NOT NULL,
  "is_active_submission" boolean DEFAULT true NOT NULL,
  CONSTRAINT "pipeline_stages_code_unique" UNIQUE ("code")
);

INSERT INTO "pipeline_stages" ("code", "display_name", "sort_order", "is_terminal", "is_active_submission")
VALUES
  ('SOURCED', 'Sourced', 10, false, true),
  ('SCREENING', 'Screening', 20, false, true),
  ('SUBMITTED_TO_CLIENT', 'Submitted to Client', 30, false, true),
  ('INTERVIEW', 'Interview', 40, false, true),
  ('OFFER', 'Offer', 50, false, true),
  ('HIRED', 'Hired', 60, true, false),
  ('REJECTED', 'Rejected', 70, true, false),
  ('WITHDRAWN', 'Withdrawn', 80, true, false)
ON CONFLICT ("code") DO NOTHING;

CREATE TABLE IF NOT EXISTS "submissions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "resume_version_id" uuid NOT NULL REFERENCES "public"."resume_versions"("id") ON DELETE restrict,
  "submitted_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "stage_code" text NOT NULL REFERENCES "public"."pipeline_stages"("code") ON DELETE restrict,
  "submission_notes" text,
  "client_feedback" text,
  "rejection_reason" text,
  "is_active" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "closed_at" timestamp with time zone
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_submissions_active_unique"
  ON "submissions" ("job_id", "candidate_id")
  WHERE "is_active" = true;

CREATE INDEX IF NOT EXISTS "idx_submissions_job_stage"
  ON "submissions" ("job_id", "stage_code", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_submissions_candidate"
  ON "submissions" ("candidate_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_submissions_submitted_by"
  ON "submissions" ("submitted_by", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "pipeline_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "from_stage_code" text REFERENCES "public"."pipeline_stages"("code") ON DELETE restrict,
  "to_stage_code" text NOT NULL REFERENCES "public"."pipeline_stages"("code") ON DELETE restrict,
  "actor_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reason" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE INDEX IF NOT EXISTS "idx_pipeline_events_submission"
  ON "pipeline_events" ("submission_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "interviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "round_number" integer NOT NULL,
  "interview_type" text NOT NULL,
  "scheduled_at" timestamp with time zone NOT NULL,
  "duration_minutes" integer NOT NULL,
  "interviewer_info" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "location_or_meeting_url" text,
  "calendar_event_ref" text,
  "outcome" text DEFAULT 'PENDING' NOT NULL,
  "feedback" text,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "interviews_submission_round_unique" UNIQUE ("submission_id", "round_number"),
  CONSTRAINT "interviews_round_positive" CHECK ("round_number" > 0),
  CONSTRAINT "interviews_duration_range" CHECK ("duration_minutes" >= 15 AND "duration_minutes" <= 480),
  CONSTRAINT "interviews_type_check" CHECK ("interview_type" IN ('PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'CLIENT')),
  CONSTRAINT "interviews_outcome_check" CHECK ("outcome" IN ('PENDING', 'PASS', 'FAIL', 'NO_SHOW', 'CANCELLED'))
);

CREATE INDEX IF NOT EXISTS "idx_interviews_submission"
  ON "interviews" ("submission_id", "scheduled_at");

CREATE INDEX IF NOT EXISTS "idx_interviews_pending_scheduled"
  ON "interviews" ("scheduled_at")
  WHERE "outcome" = 'PENDING';
