DROP TABLE IF EXISTS "timesheet_reminder_events";
DROP TABLE IF EXISTS "timesheet_reviews";
DROP TABLE IF EXISTS "timesheet_entries";
DROP TABLE IF EXISTS "timesheets";
DELETE FROM "organization_settings" WHERE "key" = 'timesheet_policy';
