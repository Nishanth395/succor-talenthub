-- =============================================================================
-- Phase D3: Demo & Interview Confirmation Workflow
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0010 and all existing data.
-- Reuses the existing `interviews` table as the single source of truth.
-- Never stores raw confirmation tokens (SHA-256 hashes only).

-- 1. Extend allowed interview types to cover HR interviews & Client Demos.
ALTER TABLE "interviews" DROP CONSTRAINT IF EXISTS "interviews_type_check";
ALTER TABLE "interviews"
  ADD CONSTRAINT "interviews_type_check" CHECK (
    "interview_type" IN (
      'PHONE',
      'VIDEO',
      'ONSITE',
      'TECHNICAL',
      'CLIENT',
      'HR',
      'CLIENT_DEMO'
    )
  );

-- 2. Confirmation history & single-use hashed token table.
CREATE TABLE IF NOT EXISTS "interview_confirmations" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "interview_id" uuid NOT NULL REFERENCES "public"."interviews"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "recruiter_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "confirmation_status" text DEFAULT 'PENDING' NOT NULL,
  "confirmation_token_hash" text NOT NULL UNIQUE,
  "token_expires_at" timestamp with time zone NOT NULL,
  "requested_at" timestamp with time zone DEFAULT now() NOT NULL,
  "responded_at" timestamp with time zone,
  "reminder_scheduled_for" timestamp with time zone,
  "reminder_sent_at" timestamp with time zone,
  "response_source" text,
  "decline_reason" text,
  "idempotency_key" text NOT NULL UNIQUE,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "interview_confirmations_status_check" CHECK (
    "confirmation_status" IN (
      'PENDING',
      'CONFIRMED',
      'DECLINED',
      'NO_RESPONSE',
      'EXPIRED',
      'CANCELLED'
    )
  ),
  CONSTRAINT "interview_confirmations_source_check" CHECK (
    "response_source" IS NULL OR "response_source" IN ('LINK', 'RECRUITER', 'SYSTEM')
  ),
  CONSTRAINT "interview_confirmations_hash_len_check" CHECK (
    char_length("confirmation_token_hash") = 64
  )
);

-- Prevent duplicate active PENDING confirmations for the same interview while keeping full history.
CREATE UNIQUE INDEX IF NOT EXISTS "idx_interview_confirmations_one_pending"
  ON "interview_confirmations" ("interview_id")
  WHERE "confirmation_status" = 'PENDING';

CREATE INDEX IF NOT EXISTS "idx_interview_confirmations_interview_created"
  ON "interview_confirmations" ("interview_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_interview_confirmations_candidate_created"
  ON "interview_confirmations" ("candidate_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_interview_confirmations_pending_reminder"
  ON "interview_confirmations" ("reminder_scheduled_for")
  WHERE "confirmation_status" = 'PENDING' AND "reminder_sent_at" IS NULL;

-- Preserve confirmation history: no DELETE granted to runtime role.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "interview_confirmations" TO talenthub_app;
    REVOKE DELETE ON TABLE "interview_confirmations" FROM talenthub_app;
  END IF;
END $$;
