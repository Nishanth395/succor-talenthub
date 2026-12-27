-- =============================================================================
-- Phase D4: Weekly Timesheet Management, Reminders, Escalations & Reporting
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0011 and all existing data.
-- Reuses existing `candidates`, `submissions` (as client assignments),
-- `accounts`, `users`, and `automation_runs` tables.
-- Never stores raw external submission tokens (SHA-256 hashes only).

-- 1. Core weekly timesheets table (one resource + one assignment + one week).
CREATE TABLE IF NOT EXISTS "timesheets" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "assignment_id" uuid NOT NULL REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "account_id" uuid NOT NULL REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "period_start" date NOT NULL,
  "period_end" date NOT NULL,
  "expected_weekly_hours" numeric(5, 2) DEFAULT 40.00 NOT NULL,
  "working_days" text[] DEFAULT ARRAY['MON','TUE','WED','THU','FRI']::text[] NOT NULL,
  "total_hours" numeric(5, 2) DEFAULT 0.00 NOT NULL,
  "status" text DEFAULT 'DRAFT' NOT NULL,
  "submission_token_hash" text UNIQUE,
  "submission_token_expires_at" timestamp with time zone,
  "submitted_at" timestamp with time zone,
  "submitted_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "approved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "approved_at" timestamp with time zone,
  "rejection_reason" text,
  "notes" text,
  "is_overdue" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "timesheets_period_check" CHECK (
    "period_end" >= "period_start" AND ("period_end" - "period_start") <= 13
  ),
  CONSTRAINT "timesheets_expected_hours_check" CHECK (
    "expected_weekly_hours" > 0 AND "expected_weekly_hours" <= 168
  ),
  CONSTRAINT "timesheets_total_hours_check" CHECK (
    "total_hours" >= 0 AND "total_hours" <= 168
  ),
  CONSTRAINT "timesheets_status_check" CHECK (
    "status" IN (
      'DRAFT',
      'SUBMITTED',
      'RECRUITER_REVIEW',
      'MANAGER_REVIEW',
      'HR_APPROVAL',
      'APPROVED',
      'REJECTED',
      'REVISION_REQUESTED'
    )
  ),
  CONSTRAINT "timesheets_token_hash_len_check" CHECK (
    "submission_token_hash" IS NULL OR char_length("submission_token_hash") = 64
  ),
  CONSTRAINT "timesheets_unique_resource_period" UNIQUE (
    "candidate_id",
    "assignment_id",
    "period_start",
    "period_end"
  )
);

CREATE INDEX IF NOT EXISTS "idx_timesheets_account_period"
  ON "timesheets" ("account_id", "period_start" DESC);

CREATE INDEX IF NOT EXISTS "idx_timesheets_status_period"
  ON "timesheets" ("status", "period_start" DESC);

CREATE INDEX IF NOT EXISTS "idx_timesheets_assignment_period"
  ON "timesheets" ("assignment_id", "period_start" DESC);

CREATE INDEX IF NOT EXISTS "idx_timesheets_overdue_status"
  ON "timesheets" ("is_overdue", "status")
  WHERE "status" NOT IN ('APPROVED', 'REJECTED');

-- 2. Daily timesheet line items (work, leave, holiday, overtime).
CREATE TABLE IF NOT EXISTS "timesheet_entries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "timesheet_id" uuid NOT NULL REFERENCES "public"."timesheets"("id") ON DELETE cascade,
  "entry_date" date NOT NULL,
  "entry_type" text DEFAULT 'WORK' NOT NULL,
  "hours" numeric(4, 2) DEFAULT 0.00 NOT NULL,
  "description" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "timesheet_entries_type_check" CHECK (
    "entry_type" IN ('WORK', 'LEAVE', 'HOLIDAY', 'OVERTIME')
  ),
  CONSTRAINT "timesheet_entries_hours_check" CHECK (
    "hours" >= 0 AND "hours" <= 24
  ),
  CONSTRAINT "timesheet_entries_unique_day_type" UNIQUE (
    "timesheet_id",
    "entry_date",
    "entry_type"
  )
);

CREATE INDEX IF NOT EXISTS "idx_timesheet_entries_timesheet_date"
  ON "timesheet_entries" ("timesheet_id", "entry_date" ASC);

-- 3. Immutable review & approval history ledger (append-only for runtime role).
CREATE TABLE IF NOT EXISTS "timesheet_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "timesheet_id" uuid NOT NULL REFERENCES "public"."timesheets"("id") ON DELETE restrict,
  "reviewer_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "action" text NOT NULL,
  "comments" text,
  "previous_status" text NOT NULL,
  "new_status" text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "timesheet_reviews_action_check" CHECK (
    "action" IN (
      'SUBMIT',
      'RESUBMIT',
      'RECRUITER_REVIEW',
      'MANAGER_REVIEW',
      'HR_APPROVAL',
      'APPROVE',
      'REJECT',
      'REQUEST_REVISION',
      'ADMIN_CORRECTION'
    )
  )
);

CREATE INDEX IF NOT EXISTS "idx_timesheet_reviews_timesheet_created"
  ON "timesheet_reviews" ("timesheet_id", "created_at" DESC);

-- 4. Idempotent Monday reminders & overdue escalation ledger.
CREATE TABLE IF NOT EXISTS "timesheet_reminder_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "timesheet_id" uuid REFERENCES "public"."timesheets"("id") ON DELETE set null,
  "assignment_id" uuid NOT NULL REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "period_start" date NOT NULL,
  "reminder_type" text NOT NULL,
  "recipient_type" text NOT NULL,
  "recipient_reference" text NOT NULL,
  "scheduled_at" timestamp with time zone NOT NULL,
  "sent_at" timestamp with time zone,
  "delivery_status" text DEFAULT 'PENDING' NOT NULL,
  "idempotency_key" text NOT NULL UNIQUE,
  "automation_run_id" uuid REFERENCES "public"."automation_runs"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "timesheet_reminder_type_check" CHECK (
    "reminder_type" IN (
      'MONDAY_REMINDER',
      'MISSING_TIMESHEET',
      'OVERDUE_ESCALATION_RECRUITER',
      'OVERDUE_ESCALATION_MANAGER',
      'OVERDUE_APPROVAL_HR'
    )
  ),
  CONSTRAINT "timesheet_reminder_recipient_type_check" CHECK (
    "recipient_type" IN ('CANDIDATE', 'RECRUITER', 'MANAGER', 'HR', 'ACCOUNT_TEAM')
  ),
  CONSTRAINT "timesheet_reminder_delivery_status_check" CHECK (
    "delivery_status" IN ('PENDING', 'SIMULATED', 'SENT', 'FAILED', 'SKIPPED')
  )
);

CREATE INDEX IF NOT EXISTS "idx_timesheet_reminders_assignment_period"
  ON "timesheet_reminder_events" ("assignment_id", "period_start" DESC);

CREATE INDEX IF NOT EXISTS "idx_timesheet_reminders_status_scheduled"
  ON "timesheet_reminder_events" ("delivery_status", "scheduled_at" DESC);

-- 5. Least-privilege runtime grants (protect approved & review history).
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "timesheets" TO talenthub_app;
    REVOKE DELETE ON TABLE "timesheets" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE "timesheet_entries" TO talenthub_app;

    GRANT SELECT, INSERT ON TABLE "timesheet_reviews" TO talenthub_app;
    REVOKE UPDATE, DELETE ON TABLE "timesheet_reviews" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "timesheet_reminder_events" TO talenthub_app;
    REVOKE DELETE ON TABLE "timesheet_reminder_events" FROM talenthub_app;
  END IF;
END $$;

-- 6. Seed default configurable organization timesheet policy (non-destructive).
INSERT INTO "organization_settings" ("key", "value")
VALUES (
  'timesheet_policy',
  '{"defaultWeeklyHours":40,"workingDays":["MON","TUE","WED","THU","FRI"],"reminderCron":"0 9 * * 1","timezone":"Asia/Kolkata","overdueSubmissionDays":2,"overdueApprovalDays":3}'::jsonb
)
ON CONFLICT ("key") DO NOTHING;
