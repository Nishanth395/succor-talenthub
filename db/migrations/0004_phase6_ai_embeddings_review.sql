-- =============================================================================
-- Phase 6: AI Resume Parsing, Human Review & pgvector Semantic Search
-- =============================================================================
-- Forward-only migration reviewed manually before commit.
-- Preserves 0000, 0001, 0002, and 0003 untouched.
-- Requires `vector` (pgvector) & `pgcrypto` extensions (installed in 0000).
-- Note: default embedding dimension is 768. Model identifier & dimensions are
-- tracked per row; dimension changes use blue/green column migration.

CREATE TABLE IF NOT EXISTS "candidate_embeddings" (
  "resume_version_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."resume_versions"("id") ON DELETE cascade,
  "candidate_id" uuid NOT NULL REFERENCES "public"."candidates"("id") ON DELETE cascade,
  "provider" text NOT NULL,
  "model_name" text NOT NULL,
  "embedding_dimensions" integer NOT NULL,
  "embedding" vector(768) NOT NULL,
  "content_hash" char(64) NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "candidate_embeddings_dims_check" CHECK ("embedding_dimensions" >= 128 AND "embedding_dimensions" <= 4096)
);

CREATE INDEX IF NOT EXISTS "idx_candidate_embeddings_candidate"
  ON "candidate_embeddings" ("candidate_id");

CREATE INDEX IF NOT EXISTS "idx_candidate_embeddings_model"
  ON "candidate_embeddings" ("provider", "model_name");

CREATE INDEX IF NOT EXISTS "idx_candidate_embeddings_hnsw"
  ON "candidate_embeddings"
  USING hnsw ("embedding" vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE TABLE IF NOT EXISTS "job_embeddings" (
  "job_id" uuid PRIMARY KEY NOT NULL REFERENCES "public"."jobs"("id") ON DELETE cascade,
  "provider" text NOT NULL,
  "model_name" text NOT NULL,
  "embedding_dimensions" integer NOT NULL,
  "embedding" vector(768) NOT NULL,
  "content_hash" char(64) NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "job_embeddings_dims_check" CHECK ("embedding_dimensions" >= 128 AND "embedding_dimensions" <= 4096)
);

CREATE INDEX IF NOT EXISTS "idx_job_embeddings_hnsw"
  ON "job_embeddings"
  USING hnsw ("embedding" vector_cosine_ops)
  WITH (m = 16, ef_construction = 64);

CREATE TABLE IF NOT EXISTS "resume_parse_reviews" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "resume_version_id" uuid NOT NULL REFERENCES "public"."resume_versions"("id") ON DELETE cascade,
  "candidate_id" uuid REFERENCES "public"."candidates"("id") ON DELETE set null,
  "review_status" text DEFAULT 'PENDING_REVIEW' NOT NULL,
  "suggested_profile" jsonb NOT NULL,
  "model_provider" text NOT NULL,
  "model_name" text NOT NULL,
  "applied_fields" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "reviewer_notes" text,
  "reviewed_by" uuid REFERENCES "public"."users"("id") ON DELETE set null,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "resume_parse_reviews_version_unique" UNIQUE ("resume_version_id"),
  CONSTRAINT "resume_parse_reviews_status_check" CHECK (
    "review_status" IN ('PENDING_REVIEW', 'APPROVED', 'PARTIALLY_APPLIED', 'DISMISSED')
  )
);

CREATE INDEX IF NOT EXISTS "idx_resume_parse_reviews_status"
  ON "resume_parse_reviews" ("review_status", "created_at" DESC);

CREATE TABLE IF NOT EXISTS "ai_processing_jobs" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "resume_version_id" uuid REFERENCES "public"."resume_versions"("id") ON DELETE cascade,
  "job_id" uuid REFERENCES "public"."jobs"("id") ON DELETE cascade,
  "job_type" text NOT NULL,
  "status" text DEFAULT 'QUEUED' NOT NULL,
  "cloud_task_name" text,
  "idempotency_key" text NOT NULL,
  "attempts" integer DEFAULT 0 NOT NULL,
  "last_error" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "ai_processing_jobs_idempotency_unique" UNIQUE ("idempotency_key"),
  CONSTRAINT "ai_processing_jobs_type_check" CHECK (
    "job_type" IN ('PARSE_RESUME', 'EMBED_RESUME', 'EMBED_JOB')
  ),
  CONSTRAINT "ai_processing_jobs_status_check" CHECK (
    "status" IN ('QUEUED', 'RUNNING', 'SUCCEEDED', 'FAILED', 'BLOCKED_COMPLIANCE')
  ),
  CONSTRAINT "ai_processing_jobs_attempts_non_negative" CHECK ("attempts" >= 0)
);

CREATE INDEX IF NOT EXISTS "idx_ai_processing_jobs_status"
  ON "ai_processing_jobs" ("status", "created_at");
