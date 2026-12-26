-- =============================================================================
-- Phase 7: HR & Workforce Management (Offers & Onboarding)
-- =============================================================================
-- Forward-only migration reviewed manually before commit.
-- Preserves 0000–0004 untouched.
-- Strictly scoped to HR and SUPER_ADMIN roles at the application layer.

CREATE SEQUENCE IF NOT EXISTS "employee_code_seq" START WITH 1 INCREMENT BY 1;

CREATE TABLE IF NOT EXISTS "offers" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "submission_id" uuid NOT NULL REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "job_id" uuid NOT NULL REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "currency" char(3) DEFAULT 'INR' NOT NULL,
  "base_compensation" numeric(12, 2),
  "compensation_details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "start_date" date,
  "status" text DEFAULT 'DRAFT' NOT NULL,
  "notes" text,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "approved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "offers_submission_unique" UNIQUE ("submission_id"),
  CONSTRAINT "offers_base_comp_non_negative" CHECK ("base_compensation" IS NULL OR "base_compensation" >= 0),
  CONSTRAINT "offers_status_check" CHECK (
    "status" IN ('DRAFT', 'PENDING_APPROVAL', 'EXTENDED', 'ACCEPTED', 'DECLINED', 'WITHDRAWN', 'EXPIRED')
  )
);

CREATE INDEX IF NOT EXISTS "idx_offers_status_updated"
  ON "offers" ("status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_offers_candidate"
  ON "offers" ("candidate_id");

CREATE TABLE IF NOT EXISTS "onboarding_records" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "offer_id" uuid NOT NULL REFERENCES "public"."offers"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "employee_code" text,
  "hr_owner_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "checklist" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "status" text DEFAULT 'PRE_BOARDING' NOT NULL,
  "joined_at" date,
  "notes" text,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "onboarding_records_offer_unique" UNIQUE ("offer_id"),
  CONSTRAINT "onboarding_records_employee_code_unique" UNIQUE ("employee_code"),
  CONSTRAINT "onboarding_records_status_check" CHECK (
    "status" IN ('PRE_BOARDING', 'IN_PROGRESS', 'COMPLETED', 'NO_SHOW')
  )
);

CREATE INDEX IF NOT EXISTS "idx_onboarding_status_updated"
  ON "onboarding_records" ("status", "updated_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_onboarding_hr_owner"
  ON "onboarding_records" ("hr_owner_id");
