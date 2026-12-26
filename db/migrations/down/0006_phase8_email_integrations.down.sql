-- Rollback script for 0006_phase8_email_integrations.sql
-- FOR ISOLATED LOCAL ROLLBACK-TEST ONLY. Never run against staging/production.

DROP TABLE IF EXISTS "email_messages";
DROP TABLE IF EXISTS "oauth_connections";
