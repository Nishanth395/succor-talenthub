-- =============================================================================
-- Phase D1: Notification Core (In-App Inbox, Delivery Ledger, Preferences, Org Settings)
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0008 and all existing data.
-- PostgreSQL is the authoritative source of truth for notifications and delivery state.
-- Email transport runs strictly in DRY_RUN mode during Phase D1.

CREATE TABLE IF NOT EXISTS "notifications" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "recipient_user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "category" text NOT NULL,
  "severity" text DEFAULT 'INFO' NOT NULL,
  "title" text NOT NULL,
  "body" text NOT NULL,
  "entity_type" text,
  "entity_id" text,
  "action_url" text,
  "idempotency_key" text NOT NULL UNIQUE,
  "read_at" timestamp with time zone,
  "archived_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notifications_category_check" CHECK (
    "category" IN ('DEMO_REMINDER', 'TIMESHEET', 'VENDOR_PAYMENT', 'JOB_ALERT', 'SYSTEM')
  ),
  CONSTRAINT "notifications_severity_check" CHECK (
    "severity" IN ('INFO', 'ACTION_REQUIRED', 'WARNING', 'URGENT')
  ),
  CONSTRAINT "notifications_action_url_check" CHECK (
    "action_url" IS NULL OR ("action_url" LIKE '/%' AND "action_url" NOT LIKE '//%')
  )
);

CREATE INDEX IF NOT EXISTS "idx_notifications_recipient_unread"
  ON "notifications" ("recipient_user_id", "read_at", "created_at" DESC)
  WHERE "archived_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_notifications_recipient_created"
  ON "notifications" ("recipient_user_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_notifications_category_created"
  ON "notifications" ("category", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "notification_deliveries" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "notification_id" uuid NOT NULL REFERENCES "public"."notifications"("id") ON DELETE cascade,
  "channel" text NOT NULL,
  "recipient_email" text,
  "provider_message_id" text,
  "status" text DEFAULT 'PENDING' NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "max_attempts" integer DEFAULT 5 NOT NULL,
  "next_attempt_at" timestamp with time zone,
  "last_error" text,
  "idempotency_key" text NOT NULL UNIQUE,
  "sent_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notification_deliveries_channel_check" CHECK (
    "channel" IN ('IN_APP', 'DRY_RUN', 'EMAIL_GMAIL', 'EMAIL_M365')
  ),
  CONSTRAINT "notification_deliveries_status_check" CHECK (
    "status" IN ('PENDING', 'SIMULATED', 'SENT', 'RETRYING', 'FAILED', 'CANCELLED')
  ),
  CONSTRAINT "notification_deliveries_attempts_check" CHECK (
    "attempts" >= 0 AND "max_attempts" >= 1 AND "attempts" <= "max_attempts"
  )
);

CREATE INDEX IF NOT EXISTS "idx_notification_deliveries_notification"
  ON "notification_deliveries" ("notification_id", "created_at" DESC);

CREATE INDEX IF NOT EXISTS "idx_notification_deliveries_status_retry"
  ON "notification_deliveries" ("status", "next_attempt_at")
  WHERE "status" IN ('PENDING', 'RETRYING');

CREATE TABLE IF NOT EXISTS "notification_preferences" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE cascade,
  "category" text NOT NULL,
  "in_app_enabled" boolean DEFAULT true NOT NULL,
  "email_enabled" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notification_preferences_category_check" CHECK (
    "category" IN ('DEMO_REMINDER', 'TIMESHEET', 'VENDOR_PAYMENT', 'JOB_ALERT', 'SYSTEM')
  ),
  CONSTRAINT "notification_preferences_user_category_unique" UNIQUE ("user_id", "category")
);

CREATE INDEX IF NOT EXISTS "idx_notification_preferences_user"
  ON "notification_preferences" ("user_id");

CREATE TABLE IF NOT EXISTS "organization_settings" (
  "key" text PRIMARY KEY NOT NULL,
  "value" jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

INSERT INTO "organization_settings" ("key", "value")
VALUES ('org_timezone', '"Asia/Kolkata"'::jsonb)
ON CONFLICT ("key") DO NOTHING;

-- Grant least-privilege runtime access to talenthub_app when present.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE
      "notifications",
      "notification_deliveries",
      "notification_preferences",
      "organization_settings"
    TO talenthub_app;
  END IF;
END $$;
