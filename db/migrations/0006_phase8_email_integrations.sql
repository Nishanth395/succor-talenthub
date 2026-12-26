-- =============================================================================
-- Phase 8: Gmail & Microsoft 365 Email Integrations
-- =============================================================================
-- Forward-only migration reviewed manually before commit.
-- Preserves 0000–0005 untouched.
-- Tokens are stored strictly as encrypted bytea blobs (Cloud KMS / AEAD);
-- plaintext tokens are never persisted or exposed via API responses.

CREATE TABLE IF NOT EXISTS "oauth_connections" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "user_id" uuid NOT NULL REFERENCES "public"."users"("id") ON DELETE restrict,
  "provider" text NOT NULL,
  "provider_email" text NOT NULL,
  "scopes" text[] DEFAULT '{}'::text[] NOT NULL,
  "encrypted_access_token" bytea NOT NULL,
  "encrypted_refresh_token" bytea NOT NULL,
  "kms_key_version" text NOT NULL,
  "token_expires_at" timestamp with time zone NOT NULL,
  "sync_cursor" text,
  "sync_status" text DEFAULT 'ACTIVE' NOT NULL,
  "last_synced_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "oauth_connections_unique_user_provider_email" UNIQUE ("user_id", "provider", "provider_email"),
  CONSTRAINT "oauth_connections_provider_check" CHECK ("provider" IN ('GOOGLE_WORKSPACE', 'MICROSOFT_365')),
  CONSTRAINT "oauth_connections_sync_status_check" CHECK ("sync_status" IN ('ACTIVE', 'REAUTH_REQUIRED', 'PAUSED', 'ERROR', 'DISCONNECTED'))
);

CREATE INDEX IF NOT EXISTS "idx_oauth_connections_user"
  ON "oauth_connections" ("user_id", "sync_status");

CREATE TABLE IF NOT EXISTS "email_messages" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "oauth_connection_id" uuid NOT NULL REFERENCES "public"."oauth_connections"("id") ON DELETE cascade,
  "provider_message_id" text NOT NULL,
  "thread_id" text,
  "direction" text DEFAULT 'INBOUND' NOT NULL,
  "from_address" text NOT NULL,
  "to_addresses" text[] DEFAULT '{}'::text[] NOT NULL,
  "subject" text,
  "has_attachments" boolean DEFAULT false NOT NULL,
  "ingested_resume_version_id" uuid REFERENCES "public"."resume_versions"("id") ON DELETE set null,
  "received_at" timestamp with time zone NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "email_messages_idempotency_unique" UNIQUE ("oauth_connection_id", "provider_message_id"),
  CONSTRAINT "email_messages_direction_check" CHECK ("direction" IN ('INBOUND', 'OUTBOUND'))
);

CREATE INDEX IF NOT EXISTS "idx_email_messages_connection_received"
  ON "email_messages" ("oauth_connection_id", "received_at" DESC);
