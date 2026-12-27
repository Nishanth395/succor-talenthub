-- =============================================================================
-- Phase D5: Vendor & Payment Management, Agreements, Invoices & Overdue Alerts
-- =============================================================================
-- Forward-only additive migration. Preserves 0000–0012 and all existing data.
-- Reuses existing `accounts`, `candidates`, `jobs`, `submissions`, `timesheets`,
-- `users`, `automation_runs`, and `organization_settings` tables.
-- Financial amounts use NUMERIC(14, 2) exclusively (never floating point).
-- Never applies real bank transfers or exposes full tax IDs in logs/alerts.

-- 1. Vendor Directory
CREATE TABLE IF NOT EXISTS "vendors" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "vendor_code" text NOT NULL UNIQUE,
  "legal_name" text NOT NULL,
  "normalized_name" text NOT NULL,
  "vendor_type" text DEFAULT 'STAFFING' NOT NULL,
  "classification" text,
  "primary_contact_name" text,
  "primary_contact_email" text,
  "primary_contact_phone" text,
  "address_line1" text,
  "city" text,
  "state" text,
  "postal_code" text,
  "country" text DEFAULT 'India',
  "tax_id_value" text,
  "tax_id_normalized" text,
  "tax_id_last4" text,
  "status" text DEFAULT 'ACTIVE' NOT NULL,
  "default_payment_terms_type" text DEFAULT 'NET_30' NOT NULL,
  "default_payment_terms_days" integer DEFAULT 30 NOT NULL,
  "default_due_date_basis" text DEFAULT 'INVOICE_DATE' NOT NULL,
  "default_currency" char(3) DEFAULT 'INR' NOT NULL,
  "agreement_start_date" date,
  "agreement_end_date" date,
  "notes" text,
  "metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  "deleted_at" timestamp with time zone,
  CONSTRAINT "vendors_type_check" CHECK (
    "vendor_type" IN ('STAFFING', 'CONSULTING', 'CONTRACTOR', 'TECHNOLOGY', 'OTHER')
  ),
  CONSTRAINT "vendors_status_check" CHECK (
    "status" IN ('ACTIVE', 'INACTIVE', 'SUSPENDED')
  ),
  CONSTRAINT "vendors_terms_type_check" CHECK (
    "default_payment_terms_type" IN ('NET_7', 'NET_15', 'NET_30', 'NET_45', 'NET_60', 'CUSTOM')
  ),
  CONSTRAINT "vendors_terms_days_check" CHECK (
    "default_payment_terms_days" >= 0 AND "default_payment_terms_days" <= 365
  ),
  CONSTRAINT "vendors_due_basis_check" CHECK (
    "default_due_date_basis" IN ('INVOICE_DATE', 'RECEIVED_DATE')
  )
);

CREATE UNIQUE INDEX IF NOT EXISTS "idx_vendors_normalized_name_active"
  ON "vendors" ("normalized_name") WHERE "deleted_at" IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "idx_vendors_tax_id_active"
  ON "vendors" ("tax_id_normalized") WHERE "tax_id_normalized" IS NOT NULL AND "deleted_at" IS NULL;

CREATE INDEX IF NOT EXISTS "idx_vendors_status_updated"
  ON "vendors" ("status", "updated_at" DESC);

-- 2. Historical Vendor Agreements (terms never retroactively overwritten)
CREATE TABLE IF NOT EXISTS "vendor_agreements" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "vendor_id" uuid NOT NULL REFERENCES "public"."vendors"("id") ON DELETE restrict,
  "agreement_reference" text NOT NULL,
  "start_date" date NOT NULL,
  "end_date" date,
  "payment_terms_type" text DEFAULT 'NET_30' NOT NULL,
  "payment_terms_days" integer DEFAULT 30 NOT NULL,
  "due_date_basis" text DEFAULT 'INVOICE_DATE' NOT NULL,
  "currency" char(3) DEFAULT 'INR' NOT NULL,
  "status" text DEFAULT 'ACTIVE' NOT NULL,
  "renewal_reminder_sent_at" timestamp with time zone,
  "document_storage_key" text,
  "document_filename" text,
  "document_sha256" text,
  "notes" text,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_agreements_dates_check" CHECK (
    "end_date" IS NULL OR "end_date" >= "start_date"
  ),
  CONSTRAINT "vendor_agreements_terms_type_check" CHECK (
    "payment_terms_type" IN ('NET_7', 'NET_15', 'NET_30', 'NET_45', 'NET_60', 'CUSTOM')
  ),
  CONSTRAINT "vendor_agreements_terms_days_check" CHECK (
    "payment_terms_days" >= 0 AND "payment_terms_days" <= 365
  ),
  CONSTRAINT "vendor_agreements_basis_check" CHECK (
    "due_date_basis" IN ('INVOICE_DATE', 'RECEIVED_DATE')
  ),
  CONSTRAINT "vendor_agreements_status_check" CHECK (
    "status" IN ('DRAFT', 'ACTIVE', 'EXPIRED', 'TERMINATED')
  ),
  CONSTRAINT "vendor_agreements_unique_ref" UNIQUE ("vendor_id", "agreement_reference")
);

CREATE INDEX IF NOT EXISTS "idx_vendor_agreements_vendor_status"
  ON "vendor_agreements" ("vendor_id", "status", "end_date");

-- 3. Vendor Invoices (private GCS document references only)
CREATE TABLE IF NOT EXISTS "vendor_invoices" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "vendor_id" uuid NOT NULL REFERENCES "public"."vendors"("id") ON DELETE restrict,
  "invoice_number" text NOT NULL,
  "normalized_invoice_number" text NOT NULL,
  "invoice_date" date NOT NULL,
  "received_date" date NOT NULL,
  "due_date" date NOT NULL,
  "subtotal_amount" numeric(14, 2) NOT NULL,
  "tax_amount" numeric(14, 2) DEFAULT 0.00 NOT NULL,
  "total_amount" numeric(14, 2) NOT NULL,
  "currency" char(3) DEFAULT 'INR' NOT NULL,
  "account_id" uuid REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "assignment_id" uuid REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "timesheet_id" uuid REFERENCES "public"."timesheets"("id") ON DELETE restrict,
  "document_storage_key" text,
  "document_filename" text,
  "document_mime_type" text,
  "document_sha256" text,
  "approval_status" text DEFAULT 'PENDING' NOT NULL,
  "payment_status" text DEFAULT 'UNPAID' NOT NULL,
  "comments" text,
  "approved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "approved_at" timestamp with time zone,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_invoices_unique_vendor_num" UNIQUE ("vendor_id", "normalized_invoice_number"),
  CONSTRAINT "vendor_invoices_amounts_check" CHECK (
    "subtotal_amount" >= 0 AND "tax_amount" >= 0 AND "total_amount" >= 0
  ),
  CONSTRAINT "vendor_invoices_approval_check" CHECK (
    "approval_status" IN ('PENDING', 'APPROVED', 'REJECTED')
  ),
  CONSTRAINT "vendor_invoices_payment_check" CHECK (
    "payment_status" IN ('UNPAID', 'PARTIALLY_PAID', 'PAID', 'CANCELLED')
  )
);

CREATE INDEX IF NOT EXISTS "idx_vendor_invoices_vendor_due"
  ON "vendor_invoices" ("vendor_id", "due_date");
CREATE INDEX IF NOT EXISTS "idx_vendor_invoices_approval_status"
  ON "vendor_invoices" ("approval_status", "payment_status");

-- 4. Vendor / Candidate Payment Obligations (freezes effective terms snapshot)
CREATE TABLE IF NOT EXISTS "vendor_payments" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_reference" text NOT NULL UNIQUE,
  "idempotency_key" text NOT NULL UNIQUE,
  "vendor_id" uuid NOT NULL REFERENCES "public"."vendors"("id") ON DELETE restrict,
  "candidate_id" uuid REFERENCES "public"."candidates"("id") ON DELETE restrict,
  "account_id" uuid REFERENCES "public"."accounts"("id") ON DELETE restrict,
  "job_id" uuid REFERENCES "public"."jobs"("id") ON DELETE restrict,
  "assignment_id" uuid REFERENCES "public"."submissions"("id") ON DELETE restrict,
  "invoice_id" uuid REFERENCES "public"."vendor_invoices"("id") ON DELETE restrict,
  "agreement_id" uuid REFERENCES "public"."vendor_agreements"("id") ON DELETE restrict,
  "timesheet_id" uuid REFERENCES "public"."timesheets"("id") ON DELETE restrict,
  "description" text NOT NULL,
  "service_period_start" date,
  "service_period_end" date,
  "subtotal_amount" numeric(14, 2) NOT NULL,
  "tax_amount" numeric(14, 2) DEFAULT 0.00 NOT NULL,
  "total_amount" numeric(14, 2) NOT NULL,
  "amount_paid" numeric(14, 2) DEFAULT 0.00 NOT NULL,
  "currency" char(3) DEFAULT 'INR' NOT NULL,
  "terms_snapshot_type" text NOT NULL,
  "terms_snapshot_days" integer NOT NULL,
  "terms_snapshot_basis" text NOT NULL,
  "due_date" date NOT NULL,
  "due_date_override_reason" text,
  "due_date_overridden_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "due_date_overridden_at" timestamp with time zone,
  "status" text DEFAULT 'DRAFT' NOT NULL,
  "paid_at" timestamp with time zone,
  "notes" text,
  "created_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "approved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "approved_at" timestamp with time zone,
  "updated_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_payments_amounts_check" CHECK (
    "subtotal_amount" >= 0
    AND "tax_amount" >= 0
    AND "total_amount" >= 0
    AND "amount_paid" >= 0
    AND "amount_paid" <= "total_amount"
  ),
  CONSTRAINT "vendor_payments_period_check" CHECK (
    "service_period_start" IS NULL
    OR "service_period_end" IS NULL
    OR "service_period_end" >= "service_period_start"
  ),
  CONSTRAINT "vendor_payments_status_check" CHECK (
    "status" IN (
      'DRAFT',
      'PENDING_APPROVAL',
      'APPROVED',
      'SCHEDULED',
      'PARTIALLY_PAID',
      'PAID',
      'OVERDUE',
      'ON_HOLD',
      'CANCELLED'
    )
  ),
  CONSTRAINT "vendor_payments_snapshot_terms_check" CHECK (
    "terms_snapshot_type" IN ('NET_7', 'NET_15', 'NET_30', 'NET_45', 'NET_60', 'CUSTOM')
    AND "terms_snapshot_days" >= 0 AND "terms_snapshot_days" <= 365
    AND "terms_snapshot_basis" IN ('INVOICE_DATE', 'RECEIVED_DATE')
  )
);

CREATE INDEX IF NOT EXISTS "idx_vendor_payments_vendor_status"
  ON "vendor_payments" ("vendor_id", "status", "due_date");
CREATE INDEX IF NOT EXISTS "idx_vendor_payments_due_status"
  ON "vendor_payments" ("due_date", "status");
CREATE INDEX IF NOT EXISTS "idx_vendor_payments_account_status"
  ON "vendor_payments" ("account_id", "status");

-- 5. Append-only partial/full payment transaction ledger
CREATE TABLE IF NOT EXISTS "vendor_payment_transactions" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "public"."vendor_payments"("id") ON DELETE restrict,
  "amount" numeric(14, 2) NOT NULL,
  "currency" char(3) DEFAULT 'INR' NOT NULL,
  "payment_date" date NOT NULL,
  "transaction_reference" text NOT NULL,
  "notes" text,
  "idempotency_key" text NOT NULL UNIQUE,
  "recorded_by" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_payment_tx_amount_check" CHECK ("amount" > 0)
);

CREATE INDEX IF NOT EXISTS "idx_vendor_payment_tx_payment_date"
  ON "vendor_payment_transactions" ("payment_id", "payment_date" DESC);

-- 6. Append-only reminder, escalation, override & resolution event ledger
CREATE TABLE IF NOT EXISTS "vendor_payment_events" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "payment_id" uuid NOT NULL REFERENCES "public"."vendor_payments"("id") ON DELETE restrict,
  "event_type" text NOT NULL,
  "reminder_offset_days" integer,
  "recipient_type" text,
  "recipient_user_id" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "message_summary" text NOT NULL,
  "acknowledged_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "acknowledged_at" timestamp with time zone,
  "resolved_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "resolved_at" timestamp with time zone,
  "idempotency_key" text NOT NULL UNIQUE,
  "automation_run_id" uuid REFERENCES "public"."automation_runs"("id") ON DELETE set null,
  "created_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "vendor_payment_events_type_check" CHECK (
    "event_type" IN (
      'DUE_REMINDER',
      'OVERDUE_ESCALATION_HR',
      'OVERDUE_ESCALATION_ADMIN',
      'DUE_DATE_OVERRIDE',
      'STATUS_CHANGE',
      'ACKNOWLEDGED',
      'RESOLVED'
    )
  )
);

CREATE INDEX IF NOT EXISTS "idx_vendor_payment_events_payment_created"
  ON "vendor_payment_events" ("payment_id", "created_at" DESC);
CREATE INDEX IF NOT EXISTS "idx_vendor_payment_events_type_created"
  ON "vendor_payment_events" ("event_type", "created_at" DESC);

-- 7. Least-privilege runtime grants (protect immutable financial & audit records)
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'talenthub_app') THEN
    GRANT SELECT, INSERT, UPDATE ON TABLE "vendors" TO talenthub_app;
    REVOKE DELETE ON TABLE "vendors" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "vendor_agreements" TO talenthub_app;
    REVOKE DELETE ON TABLE "vendor_agreements" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "vendor_invoices" TO talenthub_app;
    REVOKE DELETE ON TABLE "vendor_invoices" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "vendor_payments" TO talenthub_app;
    REVOKE DELETE ON TABLE "vendor_payments" FROM talenthub_app;

    GRANT SELECT, INSERT ON TABLE "vendor_payment_transactions" TO talenthub_app;
    REVOKE UPDATE, DELETE ON TABLE "vendor_payment_transactions" FROM talenthub_app;

    GRANT SELECT, INSERT, UPDATE ON TABLE "vendor_payment_events" TO talenthub_app;
    REVOKE DELETE ON TABLE "vendor_payment_events" FROM talenthub_app;
  END IF;
END $$;

-- 8. Seed configurable vendor payment reminder & escalation policy
INSERT INTO "organization_settings" ("key", "value")
VALUES (
  'vendor_payment_policy',
  '{"reminderDaysBefore":[7,3,1,0],"overdueEscalationHrDays":1,"overdueEscalationAdminDays":7,"skipWeekends":true,"holidays":[],"timezone":"Asia/Kolkata"}'::jsonb
)
ON CONFLICT ("key") DO NOTHING;
