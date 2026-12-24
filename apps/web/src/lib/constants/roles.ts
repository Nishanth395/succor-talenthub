/**
 * Authoritative application role identifiers approved in Phase 0.
 * Server-side authorization enforces these permissions against DB state.
 */
export const ROLES = [
  "RECRUITER",
  "MANAGER",
  "HR",
  "ACCOUNT_TEAM",
  "SUPER_ADMIN",
] as const;

export type RoleCode = (typeof ROLES)[number];

export const ROLE_LABELS: Record<RoleCode, string> = {
  RECRUITER: "Recruiter",
  MANAGER: "Manager",
  HR: "HR",
  ACCOUNT_TEAM: "Account Team",
  SUPER_ADMIN: "Super Admin",
};
