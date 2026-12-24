-- Phase 1 Baseline Smoke Migration
-- Enables core PostgreSQL extensions required by Succor TalentHub and creates
-- a minimal metadata table used strictly to verify migration apply/rollback
-- mechanics during Phase 1. Business domain tables begin in Phase 2.

CREATE EXTENSION IF NOT EXISTS pgcrypto;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pg_trgm;
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS _phase1_smoke_check (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  check_name TEXT NOT NULL UNIQUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
