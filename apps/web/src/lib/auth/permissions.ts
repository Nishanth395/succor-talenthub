import type { RoleCode } from "@/lib/constants/roles";

export const PERMISSIONS = [
  "candidates:read",
  "candidates:write",
  "candidates:merge",
  "candidates:permanent_delete",
  "resumes:read",
  "resumes:write",
  "resumes:download",
  "jobs:read_active",
  "jobs:read_all",
  "jobs:manage",
  "jobs:assign",
  "pipeline:read",
  "pipeline:write",
  "interviews:read",
  "interviews:write",
  "accounts:read",
  "accounts:write",
  "accounts:manage_team",
  "commercial:read_summary",
  "commercial:read",
  "commercial:write",
  "hr:read",
  "hr:write",
  "finance:read",
  "finance:write",
  "finance:approve",
  "finance:admin",
  "billing:read_scoped",
  "job_alerts:read",
  "job_alerts:manage",
  "intake:read",
  "intake:submit",
  "intake:review",
  "timesheets:read",
  "timesheets:write",
  "timesheets:review_recruiter",
  "timesheets:review_manager",
  "timesheets:approve_hr",
  "timesheets:reports",
  "integrations:manage_self",
  "notifications:self",
  "audit:read_team",
  "audit:read_hr",
  "audit:read_all",
  "users:manage",
  "roles:assign",
  "admin:system",
] as const;

export type Permission = (typeof PERMISSIONS)[number];

/**
 * Authoritative RBAC permission matrix approved in Phase 0/1.
 * PostgreSQL remains the source of truth for assigned user roles.
 */
export const ROLE_PERMISSIONS: Readonly<Record<RoleCode, ReadonlySet<Permission>>> = {
  RECRUITER: new Set<Permission>([
    "candidates:read",
    "candidates:write",
    "resumes:read",
    "resumes:write",
    "resumes:download",
    "jobs:read_active",
    "jobs:manage", // Scoped to assigned jobs in authorize()
    "pipeline:read",
    "pipeline:write", // Scoped to assigned jobs in authorize()
    "interviews:read",
    "interviews:write", // Scoped to assigned jobs in authorize()
    "accounts:read", // Scoped to job-linked context in callers
    "job_alerts:read", // Scoped strictly to assigned jobs in service/authorize()
    "intake:read", // View-only — no approval
    "timesheets:read", // Scoped to assigned jobs/candidates in authorize()
    "timesheets:write", // Scoped to assigned jobs/candidates in authorize()
    "timesheets:review_recruiter", // Scoped to assigned jobs/candidates in authorize()
    "timesheets:reports", // Scoped to assigned jobs/candidates in callers
    "integrations:manage_self",
    "notifications:self",
  ]),
  MANAGER: new Set<Permission>([
    "candidates:read",
    "candidates:write",
    "resumes:read",
    "resumes:write",
    "resumes:download",
    "jobs:read_active",
    "jobs:read_all",
    "jobs:manage",
    "jobs:assign",
    "pipeline:read",
    "pipeline:write",
    "interviews:read",
    "interviews:write",
    "accounts:read",
    "commercial:read_summary",
    "job_alerts:read",
    "job_alerts:manage",
    "intake:read",
    "intake:submit",
    "intake:review",
    "timesheets:read",
    "timesheets:write",
    "timesheets:review_manager",
    "timesheets:reports",
    "integrations:manage_self",
    "notifications:self",
    "audit:read_team",
  ]),
  HR: new Set<Permission>([
    // Strictly employee & workforce management data — no candidate DB, jobs, or commercial rates.
    "hr:read",
    "hr:write",
    "finance:read",
    "finance:write",
    "finance:approve",
    "timesheets:read",
    "timesheets:approve_hr",
    "timesheets:reports",
    "integrations:manage_self",
    "notifications:self",
    "audit:read_hr",
  ]),
  ACCOUNT_TEAM: new Set<Permission>([
    // Candidates, resumes & commercial data strictly scoped to managed client accounts.
    "candidates:read",
    "resumes:read",
    "resumes:download",
    "jobs:read_active",
    "jobs:manage",
    "pipeline:read",
    "interviews:read",
    "accounts:read",
    "accounts:write",
    "commercial:read_summary",
    "commercial:read",
    "commercial:write",
    "billing:read_scoped",
    "intake:read", // Strictly managed accounts only in authorize()
    "intake:submit", // Strictly managed accounts only in authorize()
    "timesheets:read", // Strictly scoped to managed accounts in authorize()
    "timesheets:reports", // Strictly scoped to managed accounts in callers
    "integrations:manage_self",
    "notifications:self",
  ]),
  SUPER_ADMIN: new Set<Permission>(PERMISSIONS),
};

export const PRIVILEGED_PERMISSIONS: ReadonlySet<Permission> = new Set<Permission>([
  "candidates:merge",
  "candidates:permanent_delete",
  "users:manage",
  "roles:assign",
  "admin:system",
  "commercial:write",
  "accounts:manage_team",
  "jobs:assign",
]);

export function getEffectivePermissions(roles: readonly RoleCode[]): Set<Permission> {
  const effective = new Set<Permission>();
  for (const role of roles) {
    const perms = ROLE_PERMISSIONS[role];
    if (perms) {
      for (const perm of perms) {
        effective.add(perm);
      }
    }
  }
  return effective;
}
