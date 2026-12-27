import type { RoleCode } from "@/lib/constants/roles";

export interface NavAccessRule {
  label: string;
  href: string;
  allowedRoles: readonly RoleCode[];
}

export const NAV_ACCESS_RULES: readonly NavAccessRule[] = [
  {
    label: "Overview",
    href: "/",
    allowedRoles: ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM", "SUPER_ADMIN"],
  },
  {
    label: "Candidates",
    href: "/candidates",
    allowedRoles: ["RECRUITER", "MANAGER", "SUPER_ADMIN"],
  },
  {
    label: "Search",
    href: "/search",
    allowedRoles: ["RECRUITER", "MANAGER", "SUPER_ADMIN"],
  },
  {
    label: "Job Alerts",
    href: "/job-alerts",
    allowedRoles: ["RECRUITER", "MANAGER", "SUPER_ADMIN"],
  },
  {
    label: "Jobs",
    href: "/jobs",
    allowedRoles: ["RECRUITER", "MANAGER", "ACCOUNT_TEAM", "SUPER_ADMIN"],
  },
  {
    label: "Accounts",
    href: "/accounts",
    allowedRoles: ["RECRUITER", "MANAGER", "ACCOUNT_TEAM", "SUPER_ADMIN"],
  },
  {
    label: "HR & Onboarding",
    href: "/hr",
    allowedRoles: ["HR", "SUPER_ADMIN"],
  },
  {
    label: "Timesheets",
    href: "/timesheets",
    allowedRoles: ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM", "SUPER_ADMIN"],
  },
  {
    label: "Vendors",
    href: "/vendors",
    allowedRoles: ["HR", "SUPER_ADMIN"],
  },
  {
    label: "Invoices",
    href: "/invoices",
    allowedRoles: ["HR", "SUPER_ADMIN"],
  },
  {
    label: "Payments",
    href: "/payments",
    allowedRoles: ["HR", "SUPER_ADMIN"],
  },
  {
    label: "Integrations",
    href: "/integrations",
    allowedRoles: ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM", "SUPER_ADMIN"],
  },
  {
    label: "Audit Logs",
    href: "/audit-logs",
    allowedRoles: ["MANAGER", "HR", "SUPER_ADMIN"],
  },
  {
    label: "Admin",
    href: "/admin/users",
    allowedRoles: ["SUPER_ADMIN"],
  },
  {
    label: "Automations",
    href: "/admin/automations",
    allowedRoles: ["SUPER_ADMIN"],
  },
];

/**
 * Filters navigation items strictly for UX visibility based on PostgreSQL-resolved roles.
 * Server-side `authorize()` remains the authoritative security boundary.
 */
export function filterNavItemsForRoles<T extends { href: string }>(
  items: readonly T[],
  roles: readonly RoleCode[] | undefined,
): T[] {
  if (!roles || roles.length === 0) {
    return items.filter((item) => item.href === "/");
  }
  const ruleMap = new Map(NAV_ACCESS_RULES.map((rule) => [rule.href, rule.allowedRoles]));
  return items.filter((item) => {
    const allowed = ruleMap.get(item.href);
    if (!allowed) return false;
    return roles.some((role) => allowed.includes(role));
  });
}
