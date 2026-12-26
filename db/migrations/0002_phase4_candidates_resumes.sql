-- =============================================================================
-- Phase 4: Shared Candidate Database & Private Resume Attribution Schema
-- =============================================================================
-- Forward-only migration reviewed manually before commit.
-- Preserves 0000_phase1_smoke.sql and 0001_phase2_identity_rbac_audit.sql.
-- Compatible with Cloud SQL PostgreSQL 16 & 18 (`pgcrypto`, `pg_trgm` installed).

CREATE TABLE IF NOT EXISTS "candidates" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "full_name" text NOT NULL,
  "primary_email" text,
  "phone_e164" text,
  "location_city" text,
  "location_country" text,
  "current_title" text,
  "current_company" text,
  "total_experience_years" numeric(4, 1),
  "notice_period_days" integer,
  "expected_compensation" numeric(12, 2),
  "compensation_currency" text,
  "work_authorization" text,
  "linkedin_url" text,
  "status" text DEFAULT 'ACTIVE' NOT NULL,
  "current_resume_version_id" uuid,
  "merged_into_candidate_id" uuid,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "candidates_status_check" CHECK ("status" IN ('ACTIVE', 'DO_NOT_CONTACT', 'PLACED', 'ARCHIVED')),
  CONSTRAINT "candidates_experience_non_negative" CHECK ("total_experience_years" IS NULL OR "total_experience_years" >= 0),
  CONSTRAINT "candidates_notice_non_negative" CHECK ("notice_period_days" IS NULL OR "notice_period_days" >= 0),
  CONSTRAINT "candidates_expected_comp_non_negative" CHECK ("expected_compensation" IS NULL OR "expected_compensation" >= 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_candidates_primary_email_active"
  ON "candidates" (lower("primary_email"))
  WHERE "primary_email" IS NOT NULL AND "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_candidates_phone_e164"
  ON "candidates" ("phone_e164")
  WHERE "phone_e164" IS NOT NULL AND "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_candidates_status_updated"
  ON "candidates" ("status", "updated_at" DESC)
  WHERE "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_candidates_full_name_trgm"
  ON "candidates" USING gin ("full_name" gin_trgm_ops);

CREATE TABLE IF NOT EXISTS "skills" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "name" text NOT NULL,
  "category" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_skills_name_lower"
  ON "skills" (lower("name"));

CREATE TABLE IF NOT EXISTS "candidate_skills" (
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE cascade,
  "skill_id" uuid NOT NULL REFERENCES "public"."skills"("id") ON DELETE restrict,
  "years_experience" numeric(4, 1),
  "source" text DEFAULT 'RECRUITER_ADDED' NOT NULL,
  "confidence" numeric(3, 2),
  CONSTRAINT "candidate_skills_pk" PRIMARY KEY ("candidate_id", "skill_id"),
  CONSTRAINT "candidate_skills_source_check" CHECK ("source" IN ('PARSED', 'RECRUITER_ADDED'))
);

CREATE TABLE IF NOT EXISTS "candidate_notes" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE cascade,
  "author_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "visibility" text DEFAULT 'TEAM' NOT NULL,
  "body" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "candidate_notes_visibility_check" CHECK ("visibility" IN ('TEAM', 'MANAGER_ONLY', 'HR_ONLY'))
);

CREATE INDEX IF NOT EXISTS "idx_candidate_notes_candidate_created"
  ON "candidate_notes" ("candidate_id", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "resume_versions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "version_number" integer NOT NULL,
  "storage_bucket" text NOT NULL,
  "storage_object_key" text NOT NULL,
  "original_filename" text NOT NULL,
  "mime_type" text NOT NULL,
  "file_size_bytes" bigint NOT NULL,
  "sha256_hash" text,
  "source_channel" text DEFAULT 'WEB_UPLOAD' NOT NULL,
  "source_reference_id" text,
  "uploaded_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "uploaded_at" timestamp with time zone DEFAULT now() NOT NULL,
  "parse_status" text DEFAULT 'PENDING_UPLOAD' NOT NULL,
  "parse_error" text,
  "parsed_text" text,
  "parsed_profile" jsonb,
  "parser_version" text,
  "parsed_at" timestamp with time zone,
  CONSTRAINT "resume_versions_storage_object_key_unique" UNIQUE ("storage_object_key"),
  CONSTRAINT "resume_versions_file_size_check" CHECK ("file_size_bytes" > 0 AND "file_size_bytes" <= 10485760),
  CONSTRAINT "resume_versions_mime_check" CHECK (
    "mime_type" IN (
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    )
  ),
  CONSTRAINT "resume_versions_source_channel_check" CHECK (
    "source_channel" IN ('WEB_UPLOAD', 'EMAIL_GMAIL', 'EMAIL_M365', 'BULK_IMPORT')
  ),
  CONSTRAINT "resume_versions_parse_status_check" CHECK (
    "parse_status" IN ('PENDING_UPLOAD', 'UPLOADED', 'PARSING', 'PROCESSED', 'FAILED')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_resume_versions_candidate_ver"
  ON "resume_versions" ("candidate_id", "version_number")
  WHERE "candidate_id" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_resume_versions_uploaded_by"
  ON "resume_versions" ("uploaded_by", "uploaded_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_resume_versions_sha256"
  ON "resume_versions" ("sha256_hash")
  WHERE "sha256_hash" IS NOT NULL;

CREATE INDEX IF NOT EXISTS "idx_resume_versions_pending_parse"
  ON "resume_versions" ("parse_status", "uploaded_at")
  WHERE "parse_status" IN ('PENDING_UPLOAD', 'UPLOADED', 'FAILED');

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'candidates_current_resume_version_fk'
  ) THEN
    ALTER TABLE "candidates"
      ADD CONSTRAINT "candidates_current_resume_version_fk"
      FOREIGN KEY ("current_resume_version_id")
      REFERENCES "public"."resume_versions"("id") ON DELETE set null;
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'candidates_merged_into_fk'
  ) THEN
    ALTER TABLE "candidates"
      ADD CONSTRAINT "candidates_merged_into_fk"
      FOREIGN KEY ("merged_into_candidate_id")
      REFERENCES "public"."candidates"("id") ON DELETE set null;
  END IF;
END $$;

CREATE TABLE IF NOT EXISTS "resume_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "resume_version_id" uuid NOT NULL REFERENCES "public"."resume_versions"("id") ON DELETE restrict,
  "event_type" text NOT NULL,
  "actor_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "resume_events_type_check" CHECK (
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
      'TRANSFERRED_ON_MERGE'
    )
  )
);

CREATE INDEX IF NOT EXISTS "idx_resume_events_version_created"
  ON "resume_events" ("resume_version_id", "created_at" DESC);
