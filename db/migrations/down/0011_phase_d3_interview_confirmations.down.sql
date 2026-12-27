DROP TABLE IF EXISTS "interview_confirmations";
ALTER TABLE "interviews" DROP CONSTRAINT IF EXISTS "interviews_type_check";
ALTER TABLE "interviews"
  ADD CONSTRAINT "interviews_type_check" CHECK (
    "interview_type" IN ('PHONE', 'VIDEO', 'ONSITE', 'TECHNICAL', 'CLIENT')
  );
