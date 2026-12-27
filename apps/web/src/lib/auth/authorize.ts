import { ROLE_PERMISSIONS, type Permission } from "@/lib/auth/permissions";
import type { AuthenticatedActor, ResourceContext } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import { ForbiddenError } from "@/lib/errors";

function hasRole(actor: AuthenticatedActor, role: RoleCode): boolean {
  return actor.roles.includes(role);
}

function canReadCommercialForAccount(
  actor: AuthenticatedActor,
  accountId: string | undefined,
): boolean {
  if (!accountId) return false;
  if (actor.commercialReadAccountIds !== undefined) {
    return actor.commercialReadAccountIds.includes(accountId);
  }
  return false;
}

function canWriteCommercialForAccount(
  actor: AuthenticatedActor,
  accountId: string | undefined,
): boolean {
  if (!accountId) return false;
  if (actor.commercialWriteAccountIds !== undefined) {
    return actor.commercialWriteAccountIds.includes(accountId);
  }
  return false;
}

function managesAccount(actor: AuthenticatedActor, accountId: string | undefined): boolean {
  if (!accountId) return false;
  return actor.managedAccountIds.includes(accountId);
}

function isSubmittedToManagedAccount(
  actor: AuthenticatedActor,
  submittedToAccountIds: readonly string[] | undefined,
): boolean {
  if (!submittedToAccountIds || submittedToAccountIds.length === 0) return false;
  return submittedToAccountIds.some((id) => actor.managedAccountIds.includes(id));
}

function isAssignedToJob(
  actor: AuthenticatedActor,
  assignedUserIds: readonly string[] | undefined,
): boolean {
  if (!assignedUserIds) return false;
  return assignedUserIds.includes(actor.userId);
}

/**
 * Centralized server-side authorization policy engine.
 * Evaluates role permissions PLUS resource-level scoping rules approved for Succor TalentHub.
 *
 * UI visibility checks never replace calling this function on the server.
 */
export function authorize(
  actor: AuthenticatedActor,
  permission: Permission,
  resource: ResourceContext = {},
): boolean {
  if (actor.roles.length === 0) {
    return false;
  }

  // Personal notification inbox & preferences are strictly self-scoped for EVERY role (including SUPER_ADMIN).
  if (permission === "notifications:self") {
    return !resource.ownerUserId || resource.ownerUserId === actor.userId;
  }

  // Super Admin holds system-wide permissions.
  if (hasRole(actor, "SUPER_ADMIN")) {
    return true;
  }

  // Evaluate each assigned role explicitly (least privilege, fail closed).
  for (const role of actor.roles) {
    const allowed = ROLE_PERMISSIONS[role];
    if (!allowed || !allowed.has(permission)) {
      continue;
    }

    if (permission === "integrations:manage_self") {
      if (resource.ownerUserId && resource.ownerUserId !== actor.userId) {
        continue;
      }
      return true;
    }

    if (role === "MANAGER") {
      return true;
    }

    if (role === "HR") {
      return true;
    }

    if (role === "RECRUITER") {
      // Recruiters have unrestricted read/write across the shared candidate database.
      if (
        permission === "candidates:read" ||
        permission === "candidates:write" ||
        permission === "resumes:read" ||
        permission === "resumes:write" ||
        permission === "resumes:download" ||
        permission === "jobs:read_active" ||
        permission === "pipeline:read" ||
        permission === "interviews:read" ||
        permission === "accounts:read"
      ) {
        return true;
      }
      // Recruiters may manage jobs, move pipelines, manage interviews, and handle timesheets ONLY when assigned.
      if (
        permission === "jobs:manage" ||
        permission === "pipeline:write" ||
        permission === "interviews:write" ||
        permission === "timesheets:read" ||
        permission === "timesheets:write" ||
        permission === "timesheets:review_recruiter"
      ) {
        if (isAssignedToJob(actor, resource.assignedUserIds)) {
          return true;
        }
        continue;
      }
      if (permission === "timesheets:reports") {
        return true;
      }
      if (permission === "job_alerts:read") {
        if (!resource.assignedUserIds || isAssignedToJob(actor, resource.assignedUserIds)) {
          return true;
        }
        continue;
      }
      if (permission === "intake:read") {
        return true;
      }
      continue;
    }

    if (role === "ACCOUNT_TEAM") {
      // Account Team CANNOT access the unrestricted candidate database —
      // only candidates/resumes submitted to client accounts they manage.
      if (
        permission === "candidates:read" ||
        permission === "resumes:read" ||
        permission === "resumes:download"
      ) {
        if (isSubmittedToManagedAccount(actor, resource.submittedToAccountIds)) {
          return true;
        }
        continue;
      }
      // Commercial terms require explicit per-account flags (can_view_commercial / can_edit_commercial).
      if (permission === "commercial:read" || permission === "commercial:read_summary") {
        if (
          managesAccount(actor, resource.accountId) &&
          canReadCommercialForAccount(actor, resource.accountId)
        ) {
          return true;
        }
        continue;
      }
      if (permission === "commercial:write") {
        if (
          managesAccount(actor, resource.accountId) &&
          canWriteCommercialForAccount(actor, resource.accountId)
        ) {
          return true;
        }
        continue;
      }
      // Account writes, managed-account job intake, and pipeline/interview reads are account-scoped.
      if (
        permission === "accounts:read" ||
        permission === "accounts:write" ||
        permission === "jobs:read_active" ||
        permission === "jobs:manage" ||
        permission === "pipeline:read" ||
        permission === "interviews:read" ||
        permission === "timesheets:read"
      ) {
        if (managesAccount(actor, resource.accountId)) {
          return true;
        }
        continue;
      }
      if (permission === "timesheets:reports") {
        return true;
      }
      if (permission === "billing:read_scoped") {
        if (!resource.accountId || managesAccount(actor, resource.accountId)) {
          return true;
        }
        continue;
      }
      if (permission === "intake:read" || permission === "intake:submit") {
        if (!resource.accountId || managesAccount(actor, resource.accountId)) {
          return true;
        }
        continue;
      }
    }
  }

  return false;
}

export function assertAuthorized(
  actor: AuthenticatedActor,
  permission: Permission,
  resource: ResourceContext = {},
): void {
  if (!authorize(actor, permission, resource)) {
    throw new ForbiddenError("You do not have permission to perform this action.");
  }
}

const COMMERCIAL_FIELDS = new Set([
  "billRateMin",
  "billRateMax",
  "bill_rate_min",
  "bill_rate_max",
  "commercialTerms",
  "commercial_terms",
  "margin",
  "billingRate",
  "billing_rate",
]);

/**
 * Strips sensitive commercial/billing fields unless caller is authorized for the account.
 */
export function redactCommercialFields<T extends Record<string, unknown>>(
  actor: AuthenticatedActor,
  record: T,
  accountId?: string,
): Partial<T> {
  if (authorize(actor, "commercial:read", { accountId })) {
    return record;
  }

  const sanitized: Partial<T> = {};
  for (const [key, value] of Object.entries(record)) {
    if (!COMMERCIAL_FIELDS.has(key)) {
      sanitized[key as keyof T] = value as T[keyof T];
    }
  }
  return sanitized;
}
