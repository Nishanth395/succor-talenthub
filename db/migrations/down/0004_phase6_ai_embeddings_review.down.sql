-- Rollback script for 0004_phase6_ai_embeddings_review.sql
-- FOR ISOLATED LOCAL ROLLBACK-TEST ONLY. Never run against staging/production.

DROP TABLE IF EXISTS "ai_processing_jobs";
DROP TABLE IF EXISTS "resume_parse_reviews";
DROP TABLE IF EXISTS "job_embeddings";
DROP TABLE IF EXISTS "candidate_embeddings";
