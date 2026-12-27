-- =============================================================================
-- Phase D2: Shared Automation Engine (Schedules, Runs & Dead-Letter Queue)
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0009 and all existing data.
-- Implements the shared automation engine only; business workflows remain
-- disabled until explicitly implemented in future phases.

CREATE TABLE IF NOT EXISTS "automation_schedules" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "job_key" text NOT NULL UNIQUE,
  "name" text NOT NULL,
  "description" text,
  "enabled" boolean DEFAULT false NOT NULL,
  "schedule_type" text DEFAULT 'CRON' NOT NULL,
  "cron_expression" text,
  "timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
  "configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "next_run_at" timestamp with time zone,
  "last_run_at" timestamp with time zone,
  "created_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "updated_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "automation_schedules_type_check" CHECK (
    "schedule_type" IN ('CRON', 'INTERVAL', 'MANUAL')
  )
);

CREATE INDEX IF NOT EXISTS "idx_automation_schedules_enabled_next"
  ON "automation_schedules" ("enabled", "next_run_at");

CREATE TABLE IF NOT EXISTS "automation_runs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "schedule_id" uuid REFERENCES "public"."automation_schedules"("id") ON DELETE set null,
  "job_key" text NOT NULL,
  "execution_type" text DEFAULT 'DRY_RUN' NOT NULL,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "idempotency_key" text NOT NULL UNIQUE,
  "started_at" timestamp with time zone,
  "completed_at" timestamp with time zone,
  "duration_ms" integer,
  "attempt_number" integer DEFAULT 1 NOT NULL,
  "triggered_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "input_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "result_summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "error_code" text,
  "error_message" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "automation_runs_exec_type_check" CHECK (
    "execution_type" IN ('SCHEDULED', 'MANUAL', 'RETRY', 'DRY_RUN')
  ),
  CONSTRAINT "automation_runs_status_check" CHECK (
    "status" IN (
      'PENDING',
      'RUNNING',
      'SUCCEEDED',
      'FAILED',
      'RETRYING',
      'CANCELLED',
      'DEAD_LETTERED'
    )
  ),
  CONSTRAINT "automation_runs_attempt_check" CHECK ("attempt_number" >= 1),
  CONSTRAINT "automation_runs_duration_check" CHECK ("duration_ms" IS NULL OR "duration_ms" >= 0)
);

CREATE INDEX IF NOT EXISTS "idx_automation_runs_job_status"
  ON "automation_runs" ("job_key", "status", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_automation_runs_schedule_created"
  ON "automation_runs" ("schedule_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_automation_runs_created_at"
  ON "automation_runs" ("created_at" DESC);

CREATE TABLE IF NOT EXISTS "automation_dead_letters" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "automation_run_id" uuid NOT NULL UNIQUE REFERENCES "public"."automation_runs"("id") ON DELETE restrict,
  "job_key" text NOT NULL,
  "failure_reason" text NOT NULL,
  "failure_details" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "original_payload" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "retry_count" integer DEFAULT 0 NOT NULL,
  "resolved_at" timestamp with time zone,
  "resolved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "automation_dead_letters_retry_check" CHECK ("retry_count" >= 0)
);

CREATE INDEX IF NOT EXISTS "idx_automation_dead_letters_unresolved"
  ON "automation_dead_letters" ("resolved_at", "created_at" DESC)
  WHERE "resolved_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_automation_dead_letters_job_created"
  ON "automation_dead_letters" ("job_key", "created_at" DESC);

-- Least-privilege runtime grants: no DELETE so execution & failure history remain intact.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE
      "automation_schedules",
      "automation_runs",
      "automation_dead_letters"
    TO talenthub_app;
    REVOKE DELETE ON TABLE
      "automation_schedules",
      "automation_runs",
      "automation_dead_letters"
    FROM talenthub_app;
  END IF;
END $$;
