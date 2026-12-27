import { ConflictError, ForbiddenError } from "@/lib/errors";
import type { TimesheetStatus } from "@/modules/timesheets/schemas";

/**
 * Explicit weekly timesheet state machine.
 * Enforced server-side inside DB transactions with row locking.
 */
export const ALLOWED_TIMESHEET_TRANSITIONS: Readonly<
  Record<TimesheetStatus, readonly TimesheetStatus[]>
> = {
  DRAFT: ["SUBMITTED"],
  SUBMITTED: ["RECRUITER_REVIEW", "REVISION_REQUESTED", "REJECTED"],
  RECRUITER_REVIEW: ["MANAGER_REVIEW", "REVISION_REQUESTED", "REJECTED"],
  MANAGER_REVIEW: ["HR_APPROVAL", "REVISION_REQUESTED", "REJECTED"],
  HR_APPROVAL: ["APPROVED", "REVISION_REQUESTED", "REJECTED"],
  REVISION_REQUESTED: ["SUBMITTED"],
  REJECTED: ["SUBMITTED"],
  // Approved timesheets are immutable except via audited SUPER_ADMIN correction.
  APPROVED: [],
};

export function canTransitionTimesheetStatus(
  from: TimesheetStatus,
  to: TimesheetStatus,
  options?: { isAdminCorrection?: boolean },
): boolean {
  if (from === "APPROVED" && to === "REVISION_REQUESTED" && options?.isAdminCorrection) {
    return true;
  }
  return ALLOWED_TIMESHEET_TRANSITIONS[from].includes(to);
}

export function assertValidTimesheetTransition(
  from: TimesheetStatus,
  to: TimesheetStatus,
  options?: { isAdminCorrection?: boolean },
): void {
  if (!canTransitionTimesheetStatus(from, to, options)) {
    throw new ConflictError(
      from === "APPROVED"
        ? "Approved timesheets are immutable and require an audited Super Admin correction."
        : `Invalid timesheet transition from ${from} to ${to}.`,
    );
  }
}

export function canEditTimesheetEntries(status: TimesheetStatus): boolean {
  return status === "DRAFT" || status === "REVISION_REQUESTED" || status === "REJECTED";
}

export function assertNotSelfApproval(params: {
  actorUserId: string;
  submittedBy: string | null;
  isSuperAdmin: boolean;
}): void {
  if (params.isSuperAdmin) return;
  if (params.submittedBy && params.submittedBy === params.actorUserId) {
    throw new ForbiddenError("You cannot review or approve a timesheet that you submitted.");
  }
}
