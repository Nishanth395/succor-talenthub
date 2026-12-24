-- Rollback for 0000_phase1_smoke.sql
-- Safe to run in local/dev environments to verify reversible migration workflow.
-- Extensions are intentionally left installed if shared by other schemas.

DROP TABLE IF EXISTS _phase1_smoke_check;
