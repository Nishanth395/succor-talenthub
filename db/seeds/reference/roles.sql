-- Reference seed for the 5 canonical Succor TalentHub RBAC roles.
-- Safe and idempotent to run across local, cloudsql_dev, staging, and production.
-- Contains NO users, NO default administrators, and NO credentials.

INSERT INTO roles (code, display_name, description) VALUES
  ('RECRUITER', 'Recruiter', 'Access to complete shared candidate database, view all active jobs, manage assigned jobs and submissions.'),
  ('MANAGER', 'Manager', 'Full candidate/job/pipeline oversight, assign and reassign jobs, commercial rate summaries, team audit scope.'),
  ('HR', 'HR', 'Strictly employee, offer, onboarding, and workforce management data plus HR audit scope.'),
  ('ACCOUNT_TEAM', 'Account Team', 'Manage client accounts, commercial rates scoped to managed accounts, and candidates submitted to managed accounts only.'),
  ('SUPER_ADMIN', 'Super Admin', 'System-wide administrative permissions including user/role management, candidate merge, permanent delete, and full audit logs.')
ON CONFLICT (code) DO UPDATE SET
  display_name = EXCLUDED.display_name,
  description = EXCLUDED.description;
