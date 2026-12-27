import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ConflictError, ForbiddenError, NotFoundError, UnauthorizedError } from "@/lib/errors";
import {
  createNotificationsService,
  type NotificationsServiceDeps,
} from "@/modules/notifications/service";
import {
  daysPastPeriodEnd,
  getPreviousWeekPeriod,
  getWeekPeriodForDate,
  validateAndSumEntries,
} from "@/modules/timesheets/periods";
import type {
  TimesheetEntryRecord,
  TimesheetRecord,
  TimesheetReminderEventRecord,
  TimesheetReviewRecord,
  TimesheetScopeFilter,
  TimesheetsRepository,
} from "@/modules/timesheets/repository";
import type {
  ApproveTimesheetInput,
  CreateTimesheetInput,
  ListTimesheetsQuery,
  PublicTimesheetSubmitInput,
  RequestRevisionInput,
  ReviewTimesheetInput,
  SubmitTimesheetInput,
  TimesheetReportsQuery,
  UpdateTimesheetInput,
} from "@/modules/timesheets/schemas";
import {
  generateTimesheetSubmissionToken,
  hashTimesheetToken,
  verifyTimesheetTokenHash,
} from "@/modules/timesheets/token";

export type SafeTimesheetRecord = Omit<
  TimesheetRecord,
  "submissionTokenHash" | "submissionTokenExpiresAt"
>;

function stripToken(row: TimesheetRecord): SafeTimesheetRecord {
  const { submissionTokenHash: _h, submissionTokenExpiresAt: _e, ...safe } = row;
  void _h;
  void _e;
  return safe;
}

function getScopeForActor(actor: AuthenticatedActor): TimesheetScopeFilter {
  if (
    actor.roles.includes("SUPER_ADMIN") ||
    actor.roles.includes("HR") ||
    actor.roles.includes("MANAGER")
  ) {
    return {};
  }
  if (actor.roles.includes("RECRUITER")) {
    return { assignedRecruiterUserId: actor.userId };
  }
  if (actor.roles.includes("ACCOUNT_TEAM")) {
    return { allowedAccountIds: actor.managedAccountIds };
  }
  return { allowedAccountIds: [] };
}

export interface TimesheetsServiceDeps {
  repository: TimesheetsRepository;
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}

export interface TimesheetReportSummary {
  expectedTimesheets: number;
  submittedTimesheets: number;
  missingTimesheets: number;
  approvedTimesheets: number;
  pendingApprovals: number;
  overdueSubmissions: number;
  rejectedOrRevision: number;
  totalApprovedHours: number;
  submissionCompliancePercent: number;
  avgApprovalTurnaroundHours: number | null;
  rows: SafeTimesheetRecord[];
}

/**
 * Phase D4 Weekly Timesheet Management Service.
 *
 * - Explicit 8-state workflow enforced inside DB transactions with row locking.
 * - Zero raw external submission tokens persisted or logged (SHA-256 hashes only).
 * - Self-approval blocked (except explicit SUPER_ADMIN override).
 * - Strict server-side RBAC scoping across all 5 roles.
 * - Monday 09:00 Asia/Kolkata reminder & overdue escalation sweep strictly DRY_RUN.
 */
export function createTimesheetsService(deps: TimesheetsServiceDeps) {
  async function notifyUsers(params: {
    userIds: string[];
    title: string;
    body: string;
    timesheetId: string;
    severity: "INFO" | "ACTION_REQUIRED" | "WARNING" | "URGENT";
    idempotencyPrefix: string;
    requestId: string;
  }): Promise<void> {
    if (!deps.notificationsDeps) return;
    const unique = Array.from(new Set(params.userIds.filter(Boolean)));
    const notif = createNotificationsService(deps.notificationsDeps);
    for (const userId of unique) {
      try {
        await notif.createNotification(
          {
            recipientUserId: userId,
            category: "TIMESHEET",
            severity: params.severity,
            title: params.title,
            body: params.body,
            entityType: "timesheet",
            entityId: params.timesheetId,
            actionUrl: "/timesheets",
            idempotencyKey: `${params.idempotencyPrefix}:${userId}`,
            sendEmail: false, // DRY_RUN safe — zero real emails sent.
          },
          { requestId: params.requestId },
        );
      } catch {
        // Notification failure must never abort transactional timesheet state updates.
      }
    }
  }

  return {
    async listTimesheets(
      actor: AuthenticatedActor,
      query: ListTimesheetsQuery,
    ): Promise<SafeTimesheetRecord[]> {
      const scope = getScopeForActor(actor);
      assertAuthorized(actor, "timesheets:reports");
      const rows = await deps.repository.list(query, scope);
      return rows.map(stripToken);
    },

    async getTimesheetDetail(
      actor: AuthenticatedActor,
      id: string,
    ): Promise<{
      timesheet: SafeTimesheetRecord;
      entries: TimesheetEntryRecord[];
      reviews: TimesheetReviewRecord[];
    }> {
      const ts = await deps.repository.findById(id);
      if (!ts) throw new NotFoundError("Timesheet not found.");
      const assignment = await deps.repository.getAssignmentContext(ts.assignmentId);
      assertAuthorized(actor, "timesheets:read", {
        accountId: ts.accountId,
        assignedUserIds: assignment?.assignedRecruiterUserIds ?? [],
      });

      const [entries, reviews] = await Promise.all([
        deps.repository.listEntries(id),
        deps.repository.listReviews(id),
      ]);
      return { timesheet: stripToken(ts), entries, reviews };
    },

    async createTimesheet(
      actor: AuthenticatedActor,
      input: CreateTimesheetInput,
      requestId: string,
      now = new Date(),
    ): Promise<{ timesheet: SafeTimesheetRecord; submissionPath: string | null }> {
      const assignment = await deps.repository.getAssignmentContext(input.assignmentId);
      if (!assignment) throw new NotFoundError("Client assignment not found.");

      assertAuthorized(actor, "timesheets:write", {
        accountId: assignment.accountId,
        assignedUserIds: assignment.assignedRecruiterUserIds,
      });

      const policy = await deps.repository.getPolicy();
      const computed = input.periodEnd
        ? { periodStart: input.periodStart, periodEnd: input.periodEnd }
        : getWeekPeriodForDate(input.periodStart, policy.timezone);

      const totalHours = validateAndSumEntries({
        entries: input.entries,
        periodStart: computed.periodStart,
        periodEnd: computed.periodEnd,
      });

      const existing = await deps.repository.findByAssignmentPeriod(
        assignment.assignmentId,
        assignment.candidateId,
        computed.periodStart,
        computed.periodEnd,
      );
      if (existing) {
        throw new ConflictError(
          "A timesheet already exists for this resource, assignment, and weekly period.",
        );
      }

      let rawToken: string | null = null;
      let tokenHash: string | null = null;
      let tokenExpiresAt: Date | null = null;
      if (input.generateSubmissionLink) {
        rawToken = generateTimesheetSubmissionToken();
        tokenHash = hashTimesheetToken(rawToken);
        tokenExpiresAt = new Date(now.getTime() + 7 * 86_400_000);
      }

      const created = await deps.repository.create({
        candidateId: assignment.candidateId,
        assignmentId: assignment.assignmentId,
        accountId: assignment.accountId,
        periodStart: computed.periodStart,
        periodEnd: computed.periodEnd,
        expectedWeeklyHours: input.expectedWeeklyHours ?? policy.defaultWeeklyHours,
        workingDays: input.workingDays ?? policy.workingDays,
        totalHours,
        notes: input.notes ?? null,
        entries: input.entries,
        tokenHash,
        tokenExpiresAt,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "TIMESHEET_CREATED",
        entityType: "timesheet",
        entityId: created.id,
        requestId,
        changes: {
          assignmentId: assignment.assignmentId,
          periodStart: computed.periodStart,
          periodEnd: computed.periodEnd,
          totalHours,
          hasExternalLink: Boolean(rawToken),
        },
      });

      return {
        timesheet: stripToken(created),
        submissionPath: rawToken ? `/timesheet-submit/${rawToken}` : null,
      };
    },

    async updateDraft(
      actor: AuthenticatedActor,
      id: string,
      input: UpdateTimesheetInput,
      requestId: string,
    ): Promise<SafeTimesheetRecord> {
      const existing = await deps.repository.findById(id);
      if (!existing) throw new NotFoundError("Timesheet not found.");
      const assignment = await deps.repository.getAssignmentContext(existing.assignmentId);
      assertAuthorized(actor, "timesheets:write", {
        accountId: existing.accountId,
        assignedUserIds: assignment?.assignedRecruiterUserIds ?? [],
      });

      const totalHours =
        input.entries !== undefined
          ? validateAndSumEntries({
              entries: input.entries,
              periodStart: existing.periodStart,
              periodEnd: existing.periodEnd,
            })
          : undefined;

      const updated = await deps.repository.updateDraft({
        id,
        expectedWeeklyHours: input.expectedWeeklyHours,
        workingDays: input.workingDays,
        notes: input.notes,
        entries: input.entries,
        totalHours,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "TIMESHEET_UPDATED",
        entityType: "timesheet",
        entityId: id,
        requestId,
        changes: { updatedFields: Object.keys(input), totalHours: updated.totalHours },
      });
      return stripToken(updated);
    },

    async submitTimesheet(
      actor: AuthenticatedActor,
      id: string,
      input: SubmitTimesheetInput,
      requestId: string,
      now = new Date(),
    ): Promise<SafeTimesheetRecord> {
      const existing = await deps.repository.findById(id);
      if (!existing) throw new NotFoundError("Timesheet not found.");
      const assignment = await deps.repository.getAssignmentContext(existing.assignmentId);
      assertAuthorized(actor, "timesheets:write", {
        accountId: existing.accountId,
        assignedUserIds: assignment?.assignedRecruiterUserIds ?? [],
      });

      const isResubmit = existing.status === "REVISION_REQUESTED" || existing.status === "REJECTED";
      const { updated } = await deps.repository.transitionWithLock({
        id,
        expectedActorUserId: actor.userId,
        isSuperAdmin: actor.roles.includes("SUPER_ADMIN"),
        targetStatus: "SUBMITTED",
        action: isResubmit ? "RESUBMIT" : "SUBMIT",
        comments: input.notes ?? null,
        notes: input.notes !== undefined ? input.notes : undefined,
        invalidateToken: true,
        now,
      });

      await notifyUsers({
        userIds: assignment?.assignedRecruiterUserIds ?? [],
        title: `Timesheet submitted (${updated.periodStart})`,
        body: `${existing.candidateName ?? "Resource"} timesheet for ${updated.periodStart} to ${updated.periodEnd} (${updated.totalHours}h) is ready for recruiter review.`,
        timesheetId: id,
        severity: "ACTION_REQUIRED",
        idempotencyPrefix: `ts_sub:${id}:${updated.updatedAt.getTime()}`,
        requestId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: isResubmit ? "TIMESHEET_RESUBMITTED" : "TIMESHEET_SUBMITTED",
        entityType: "timesheet",
        entityId: id,
        requestId,
        changes: { totalHours: updated.totalHours },
      });
      return stripToken(updated);
    },

    async getPublicTimesheetView(rawToken: string, now = new Date()) {
      const hash = hashTimesheetToken(rawToken);
      const ts = await deps.repository.findByTokenHash(hash);
      if (
        !ts ||
        !ts.submissionTokenHash ||
        !verifyTimesheetTokenHash(hash, ts.submissionTokenHash)
      ) {
        throw new UnauthorizedError("Invalid timesheet submission link.");
      }
      if (ts.submissionTokenExpiresAt && ts.submissionTokenExpiresAt.getTime() <= now.getTime()) {
        throw new ConflictError("This timesheet submission link has expired.");
      }
      if (ts.status !== "DRAFT" && ts.status !== "REVISION_REQUESTED" && ts.status !== "REJECTED") {
        throw new ConflictError("This timesheet has already been submitted.");
      }
      const entries = await deps.repository.listEntries(ts.id);
      return {
        periodStart: ts.periodStart,
        periodEnd: ts.periodEnd,
        expectedWeeklyHours: ts.expectedWeeklyHours,
        workingDays: ts.workingDays,
        status: ts.status,
        entries: entries.map((e) => ({
          entryDate: e.entryDate,
          entryType: e.entryType,
          hours: e.hours,
          description: e.description ?? undefined,
        })),
      };
    },

    async submitByPublicToken(
      input: PublicTimesheetSubmitInput,
      requestId: string,
      now = new Date(),
    ): Promise<SafeTimesheetRecord> {
      const hash = hashTimesheetToken(input.token);
      const ts = await deps.repository.findByTokenHash(hash);
      if (
        !ts ||
        !ts.submissionTokenHash ||
        !verifyTimesheetTokenHash(hash, ts.submissionTokenHash)
      ) {
        throw new UnauthorizedError("Invalid timesheet submission link.");
      }
      if (ts.submissionTokenExpiresAt && ts.submissionTokenExpiresAt.getTime() <= now.getTime()) {
        throw new ConflictError("This timesheet submission link has expired.");
      }

      const totalHours = validateAndSumEntries({
        entries: input.entries,
        periodStart: ts.periodStart,
        periodEnd: ts.periodEnd,
      });

      const isResubmit = ts.status === "REVISION_REQUESTED" || ts.status === "REJECTED";
      const { updated } = await deps.repository.transitionWithLock({
        id: ts.id,
        expectedActorUserId: null,
        isSuperAdmin: false,
        targetStatus: "SUBMITTED",
        action: isResubmit ? "RESUBMIT" : "SUBMIT",
        comments: input.notes ?? "Submitted via secure candidate link.",
        notes: input.notes ?? null,
        entries: input.entries,
        totalHours,
        invalidateToken: true,
        now,
      });

      const assignment = await deps.repository.getAssignmentContext(ts.assignmentId);
      await notifyUsers({
        userIds: assignment?.assignedRecruiterUserIds ?? [],
        title: `Timesheet submitted via link (${updated.periodStart})`,
        body: `External resource submitted ${updated.totalHours}h for ${updated.periodStart} to ${updated.periodEnd}.`,
        timesheetId: ts.id,
        severity: "ACTION_REQUIRED",
        idempotencyPrefix: `ts_link_sub:${ts.id}:${now.getTime()}`,
        requestId,
      });

      await deps.auditWriter.write({
        actorId: null,
        actorRole: null,
        action: "TIMESHEET_SUBMITTED_VIA_LINK",
        entityType: "timesheet",
        entityId: ts.id,
        requestId,
        changes: { totalHours },
      });
      return stripToken(updated);
    },

    async reviewTimesheet(
      actor: AuthenticatedActor,
      id: string,
      input: ReviewTimesheetInput,
      requestId: string,
      now = new Date(),
    ): Promise<SafeTimesheetRecord> {
      const existing = await deps.repository.findById(id);
      if (!existing) throw new NotFoundError("Timesheet not found.");
      const assignment = await deps.repository.getAssignmentContext(existing.assignmentId);

      const requiredPermission =
        input.stage === "RECRUITER_REVIEW"
          ? "timesheets:review_recruiter"
          : input.stage === "MANAGER_REVIEW"
            ? "timesheets:review_manager"
            : "timesheets:approve_hr";

      assertAuthorized(actor, requiredPermission, {
        accountId: existing.accountId,
        assignedUserIds: assignment?.assignedRecruiterUserIds ?? [],
      });

      const { updated, previousStatus } = await deps.repository.transitionWithLock({
        id,
        expectedActorUserId: actor.userId,
        isSuperAdmin: actor.roles.includes("SUPER_ADMIN"),
        targetStatus: input.stage,
        action: input.stage,
        comments: input.comments ?? null,
        checkSelfApproval: true,
        now,
      });

      if (input.stage === "RECRUITER_REVIEW" || input.stage === "MANAGER_REVIEW") {
        const recipients =
          input.stage === "RECRUITER_REVIEW"
            ? await deps.repository.listManagerUserIds()
            : await deps.repository.listHrUserIds();
        await notifyUsers({
          userIds: recipients,
          title:
            input.stage === "RECRUITER_REVIEW"
              ? `Manager review required (${updated.periodStart})`
              : `HR approval required (${updated.periodStart})`,
          body: `${existing.candidateName ?? "Resource"} (${updated.totalHours}h) moved from ${previousStatus} to ${input.stage}.`,
          timesheetId: id,
          severity: "ACTION_REQUIRED",
          idempotencyPrefix: `ts_rev:${id}:${input.stage}:${now.getTime()}`,
          requestId,
        });
      }

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: `TIMESHEET_${input.stage}`,
        entityType: "timesheet",
        entityId: id,
        requestId,
        changes: { previousStatus, newStatus: input.stage },
      });
      return stripToken(updated);
    },

    async approveTimesheet(
      actor: AuthenticatedActor,
      id: string,
      input: ApproveTimesheetInput,
      requestId: string,
      now = new Date(),
    ): Promise<SafeTimesheetRecord> {
      const existing = await deps.repository.findById(id);
      if (!existing) throw new NotFoundError("Timesheet not found.");
      assertAuthorized(actor, "timesheets:approve_hr", { accountId: existing.accountId });

      const { updated, previousStatus } = await deps.repository.transitionWithLock({
        id,
        expectedActorUserId: actor.userId,
        isSuperAdmin: actor.roles.includes("SUPER_ADMIN"),
        targetStatus: "APPROVED",
        action: "APPROVE",
        comments: input.comments ?? null,
        checkSelfApproval: true,
        now,
      });

      const assignment = await deps.repository.getAssignmentContext(existing.assignmentId);
      const acctTeam = await deps.repository.listAccountTeamUserIds(existing.accountId);
      await notifyUsers({
        userIds: [...(assignment?.assignedRecruiterUserIds ?? []), ...acctTeam],
        title: `Timesheet approved (${updated.periodStart})`,
        body: `${existing.candidateName ?? "Resource"} (${updated.totalHours}h) approved for ${updated.periodStart} to ${updated.periodEnd}.`,
        timesheetId: id,
        severity: "INFO",
        idempotencyPrefix: `ts_approved:${id}`,
        requestId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "TIMESHEET_APPROVED",
        entityType: "timesheet",
        entityId: id,
        requestId,
        changes: { previousStatus, totalHours: updated.totalHours },
      });
      return stripToken(updated);
    },

    async requestRevision(
      actor: AuthenticatedActor,
      id: string,
      input: RequestRevisionInput,
      requestId: string,
      now = new Date(),
    ): Promise<SafeTimesheetRecord> {
      const existing = await deps.repository.findById(id);
      if (!existing) throw new NotFoundError("Timesheet not found.");
      const assignment = await deps.repository.getAssignmentContext(existing.assignmentId);

      const isAdminCorrection = input.mode === "ADMIN_CORRECTION";
      if (isAdminCorrection && !actor.roles.includes("SUPER_ADMIN")) {
        throw new ForbiddenError("Only Super Admin may perform an approved timesheet correction.");
      }

      const canAct =
        actor.roles.includes("SUPER_ADMIN") ||
        actor.roles.includes("HR") ||
        actor.roles.includes("MANAGER") ||
        (actor.roles.includes("RECRUITER") &&
          Boolean(assignment?.assignedRecruiterUserIds.includes(actor.userId)));
      if (!canAct) {
        throw new ForbiddenError("You do not have permission to return this timesheet.");
      }

      const targetStatus = input.mode === "REJECTED" ? "REJECTED" : "REVISION_REQUESTED";
      const { updated, previousStatus } = await deps.repository.transitionWithLock({
        id,
        expectedActorUserId: actor.userId,
        isSuperAdmin: actor.roles.includes("SUPER_ADMIN"),
        targetStatus,
        action:
          input.mode === "ADMIN_CORRECTION"
            ? "ADMIN_CORRECTION"
            : input.mode === "REJECTED"
              ? "REJECT"
              : "REQUEST_REVISION",
        comments: input.reason,
        rejectionReason: input.reason,
        isAdminCorrection,
        now,
      });

      await notifyUsers({
        userIds: assignment?.assignedRecruiterUserIds ?? [],
        title: `Timesheet ${targetStatus.replaceAll("_", " ").toLowerCase()} (${updated.periodStart})`,
        body: `${existing.candidateName ?? "Resource"} (${updated.periodStart}): ${input.reason}`,
        timesheetId: id,
        severity: targetStatus === "REJECTED" ? "WARNING" : "ACTION_REQUIRED",
        idempotencyPrefix: `ts_revreq:${id}:${now.getTime()}`,
        requestId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: `TIMESHEET_${input.mode}`,
        entityType: "timesheet",
        entityId: id,
        requestId,
        changes: { previousStatus, targetStatus, reason: input.reason },
      });
      return stripToken(updated);
    },

    async listReminders(
      actor: AuthenticatedActor,
      limit = 50,
    ): Promise<TimesheetReminderEventRecord[]> {
      assertAuthorized(actor, "timesheets:reports");
      return deps.repository.listReminderEvents(limit, getScopeForActor(actor));
    },

    async getReports(
      actor: AuthenticatedActor,
      query: TimesheetReportsQuery,
    ): Promise<TimesheetReportSummary> {
      assertAuthorized(actor, "timesheets:reports");
      const { rows, expectedCount } = await deps.repository.getReportData(
        query,
        getScopeForActor(actor),
      );
      const safeRows = rows.map(stripToken);

      const submittedTimesheets = safeRows.filter((r) => r.status !== "DRAFT").length;
      const approvedRows = safeRows.filter((r) => r.status === "APPROVED");
      const pendingApprovals = safeRows.filter((r) =>
        ["SUBMITTED", "RECRUITER_REVIEW", "MANAGER_REVIEW", "HR_APPROVAL"].includes(r.status),
      ).length;
      const overdueSubmissions = safeRows.filter((r) => r.isOverdue).length;
      const rejectedOrRevision = safeRows.filter(
        (r) => r.status === "REJECTED" || r.status === "REVISION_REQUESTED",
      ).length;
      const totalApprovedHours =
        Math.round(approvedRows.reduce((sum, r) => sum + r.totalHours, 0) * 100) / 100;
      const missingTimesheets = Math.max(0, expectedCount - submittedTimesheets);
      const submissionCompliancePercent =
        expectedCount > 0 ? Math.round((submittedTimesheets / expectedCount) * 1000) / 10 : 100;

      const turnaroundHours = approvedRows
        .filter((r) => r.submittedAt && r.approvedAt)
        .map((r) => (r.approvedAt!.getTime() - r.submittedAt!.getTime()) / 3_600_000)
        .filter((h) => h >= 0);
      const avgApprovalTurnaroundHours =
        turnaroundHours.length > 0
          ? Math.round((turnaroundHours.reduce((a, b) => a + b, 0) / turnaroundHours.length) * 10) /
            10
          : null;

      return {
        expectedTimesheets: expectedCount,
        submittedTimesheets,
        missingTimesheets,
        approvedTimesheets: approvedRows.length,
        pendingApprovals,
        overdueSubmissions,
        rejectedOrRevision,
        totalApprovedHours,
        submissionCompliancePercent,
        avgApprovalTurnaroundHours,
        rows: safeRows,
      };
    },

    /**
     * Weekly Monday 09:00 Asia/Kolkata reminder & overdue escalation sweep (DRY_RUN safe).
     * Executed by D2 automation engine (`timesheets.weekly_reminders`).
     */
    async runWeeklyReminderSweep(
      requestId: string,
      now = new Date(),
      automationRunId?: string | null,
    ): Promise<{
      periodStart: string;
      periodEnd: string;
      timezone: string;
      assignmentsChecked: number;
      remindersCreated: number;
      escalationsCreated: number;
      skippedApprovedOrInactive: number;
    }> {
      const policy = await deps.repository.getPolicy();
      const { periodStart, periodEnd } = getPreviousWeekPeriod(now, policy.timezone);
      const daysPast = daysPastPeriodEnd(periodEnd, now, policy.timezone);

      const [assignments, managers, hrs] = await Promise.all([
        deps.repository.listActiveAssignments(),
        deps.repository.listManagerUserIds(),
        deps.repository.listHrUserIds(),
      ]);

      let remindersCreated = 0;
      let escalationsCreated = 0;
      let skippedApprovedOrInactive = 0;

      for (const a of assignments) {
        // Skip future assignments or inactive/closed jobs.
        if (
          a.stageCode !== "HIRED" ||
          a.jobStatus === "CANCELLED" ||
          a.jobStatus === "CLOSED" ||
          (a.hiredAt && a.hiredAt.toISOString().slice(0, 10) > periodEnd)
        ) {
          skippedApprovedOrInactive += 1;
          continue;
        }

        const existing = await deps.repository.findByAssignmentPeriod(
          a.assignmentId,
          a.candidateId,
          periodStart,
          periodEnd,
        );
        if (existing?.status === "APPROVED") {
          skippedApprovedOrInactive += 1;
          continue;
        }

        const needsSubmission =
          !existing ||
          existing.status === "DRAFT" ||
          existing.status === "REVISION_REQUESTED" ||
          existing.status === "REJECTED";

        if (needsSubmission) {
          // 1. Monday reminder to candidate/resource (DRY_RUN).
          const candEv = await deps.repository.createReminderEventIdempotent({
            timesheetId: existing?.id ?? null,
            assignmentId: a.assignmentId,
            candidateId: a.candidateId,
            periodStart,
            reminderType: existing ? "MONDAY_REMINDER" : "MISSING_TIMESHEET",
            recipientType: "CANDIDATE",
            recipientReference: a.candidateEmail ?? a.candidateId,
            scheduledAt: now,
            sentAt: now,
            deliveryStatus: "SIMULATED",
            idempotencyKey: `ts_rem:${a.assignmentId}:${periodStart}:CANDIDATE`,
            automationRunId: automationRunId ?? null,
          });
          if (candEv.created) remindersCreated += 1;

          // 2. Notify Account Team contacts when assigned.
          const acctUsers = await deps.repository.listAccountTeamUserIds(a.accountId);
          for (const acctUserId of acctUsers) {
            const acctEv = await deps.repository.createReminderEventIdempotent({
              timesheetId: existing?.id ?? null,
              assignmentId: a.assignmentId,
              candidateId: a.candidateId,
              periodStart,
              reminderType: "MONDAY_REMINDER",
              recipientType: "ACCOUNT_TEAM",
              recipientReference: acctUserId,
              scheduledAt: now,
              sentAt: now,
              deliveryStatus: "SIMULATED",
              idempotencyKey: `ts_rem:${a.assignmentId}:${periodStart}:ACCT:${acctUserId}`,
              automationRunId: automationRunId ?? null,
            });
            if (acctEv.created) {
              remindersCreated += 1;
              await notifyUsers({
                userIds: [acctUserId],
                title: `Pending timesheet: ${a.candidateName}`,
                body: `[DRY_RUN] Weekly timesheet missing for ${periodStart} to ${periodEnd} (${a.accountName}).`,
                timesheetId: existing?.id ?? a.assignmentId,
                severity: "INFO",
                idempotencyPrefix: `ts_mon_acct:${a.assignmentId}:${periodStart}`,
                requestId,
              });
            }
          }

          // 3. Overdue submission escalation to recruiter & manager.
          if (daysPast >= policy.overdueSubmissionDays) {
            if (existing && !existing.isOverdue) {
              await deps.repository.markOverdue(existing.id, true, now);
            }
            for (const recId of a.assignedRecruiterUserIds) {
              const ev = await deps.repository.createReminderEventIdempotent({
                timesheetId: existing?.id ?? null,
                assignmentId: a.assignmentId,
                candidateId: a.candidateId,
                periodStart,
                reminderType: "OVERDUE_ESCALATION_RECRUITER",
                recipientType: "RECRUITER",
                recipientReference: recId,
                scheduledAt: now,
                sentAt: now,
                deliveryStatus: "SIMULATED",
                idempotencyKey: `ts_esc_rec:${a.assignmentId}:${periodStart}:${recId}`,
                automationRunId: automationRunId ?? null,
              });
              if (ev.created) {
                escalationsCreated += 1;
                await notifyUsers({
                  userIds: [recId],
                  title: `Overdue timesheet: ${a.candidateName}`,
                  body: `Timesheet for ${periodStart} to ${periodEnd} is ${daysPast} day(s) past period end.`,
                  timesheetId: existing?.id ?? a.assignmentId,
                  severity: "WARNING",
                  idempotencyPrefix: `ts_ovd_rec:${a.assignmentId}:${periodStart}`,
                  requestId,
                });
              }
            }
            for (const mgrId of managers) {
              const ev = await deps.repository.createReminderEventIdempotent({
                timesheetId: existing?.id ?? null,
                assignmentId: a.assignmentId,
                candidateId: a.candidateId,
                periodStart,
                reminderType: "OVERDUE_ESCALATION_MANAGER",
                recipientType: "MANAGER",
                recipientReference: mgrId,
                scheduledAt: now,
                sentAt: now,
                deliveryStatus: "SIMULATED",
                idempotencyKey: `ts_esc_mgr:${a.assignmentId}:${periodStart}:${mgrId}`,
                automationRunId: automationRunId ?? null,
              });
              if (ev.created) {
                escalationsCreated += 1;
                await notifyUsers({
                  userIds: [mgrId],
                  title: `Escalation — overdue timesheet (${a.candidateName})`,
                  body: `${a.candidateName} (${a.accountName}) timesheet for ${periodStart} to ${periodEnd} is overdue.`,
                  timesheetId: existing?.id ?? a.assignmentId,
                  severity: "URGENT",
                  idempotencyPrefix: `ts_ovd_mgr:${a.assignmentId}:${periodStart}`,
                  requestId,
                });
              }
            }
          }
        } else if (existing && daysPast >= policy.overdueApprovalDays) {
          // 4. Overdue approval alert to HR.
          for (const hrId of hrs) {
            const ev = await deps.repository.createReminderEventIdempotent({
              timesheetId: existing.id,
              assignmentId: a.assignmentId,
              candidateId: a.candidateId,
              periodStart,
              reminderType: "OVERDUE_APPROVAL_HR",
              recipientType: "HR",
              recipientReference: hrId,
              scheduledAt: now,
              sentAt: now,
              deliveryStatus: "SIMULATED",
              idempotencyKey: `ts_esc_hr:${a.assignmentId}:${periodStart}:${hrId}`,
              automationRunId: automationRunId ?? null,
            });
            if (ev.created) {
              escalationsCreated += 1;
              await notifyUsers({
                userIds: [hrId],
                title: `Overdue timesheet approval (${a.candidateName})`,
                body: `Timesheet in ${existing.status} for ${periodStart} to ${periodEnd} awaits HR approval.`,
                timesheetId: existing.id,
                severity: "ACTION_REQUIRED",
                idempotencyPrefix: `ts_ovd_hr:${a.assignmentId}:${periodStart}`,
                requestId,
              });
            }
          }
        }
      }

      return {
        periodStart,
        periodEnd,
        timezone: policy.timezone,
        assignmentsChecked: assignments.length,
        remindersCreated,
        escalationsCreated,
        skippedApprovedOrInactive,
      };
    },
  };
}
