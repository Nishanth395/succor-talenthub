-- Rollback script for 0005_phase7_hr_workforce.sql
-- FOR ISOLATED LOCAL ROLLBACK-TEST ONLY. Never run against staging/production.

DROP TABLE IF EXISTS "onboarding_records";
DROP TABLE IF EXISTS "offers";
DROP SEQUENCE IF EXISTS "employee_code_seq";
