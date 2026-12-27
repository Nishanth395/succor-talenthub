DROP TABLE IF EXISTS "vendor_payment_events";
DROP TABLE IF EXISTS "vendor_payment_transactions";
DROP TABLE IF EXISTS "vendor_payments";
DROP TABLE IF EXISTS "vendor_invoices";
DROP TABLE IF EXISTS "vendor_agreements";
DROP TABLE IF EXISTS "vendors";
DELETE FROM "organization_settings" WHERE "key" = 'vendor_payment_policy';
