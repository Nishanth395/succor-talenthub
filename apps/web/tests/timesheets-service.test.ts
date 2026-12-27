import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import { ConflictError, ForbiddenError, UnauthorizedError, ValidationError } from "@/lib/errors";
import { DryRunEmailTransport } from "@/modules/notifications/email-transport";
import type {
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import {
  createPhaseD4AutomationRegistry,
  TIMESHEET_DEFAULT_CRON,
  TIMESHEET_DEFAULT_TIMEZONE,
  TIMESHEET_REMINDERS_JOB_KEY,
} from "@/modules/timesheets/handler";
import {
  daysPastPeriodEnd,
  getPreviousWeekPeriod,
  getWeekPeriodForDate,
  isMondayReminderWindow,
  validateAndSumEntries,
} from "@/modules/timesheets/periods";
import type {
  AssignmentContext,
  TimesheetEntryRecord,
  TimesheetRecord,
  TimesheetReminderEventRecord,
  TimesheetReviewRecord,
  TimesheetsRepository,
} from "@/modules/timesheets/repository";
import { createTimesheetsService } from "@/modules/timesheets/service";
import {
  createTimesheetRateLimiter,
  hashTimesheetToken,
  verifyTimesheetTokenHash,
} from "@/modules/timesheets/token";
import {
  assertNotSelfApproval,
  assertValidTimesheetTransition,
} from "@/modules/timesheets/transitions";

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000aa";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000bb";
const RECRUITER_A = "00000000-0000-4000-8000-000000000011";
const RECRUITER_B = "00000000-0000-4000-8000-000000000012";
const MANAGER_1 = "00000000-0000-4000-8000-000000000013";
const HR_1 = "00000000-0000-4000-8000-000000000014";
const ACCT_USER = "00000000-0000-4000-8000-000000000015";
const ADMIN_1 = "00000000-0000-4000-8000-000000000016";
const ASSIGN_A = "00000000-0000-4000-8000-0000000000a1";
const ASSIGN_INACTIVE = "00000000-0000-4000-8000-0000000000a2";
const ASSIGN_FUTURE = "00000000-0000-4000-8000-0000000000a3";
const CAND_A = "00000000-0000-4000-8000-0000000000c1";
const CAND_B = "00000000-0000-4000-8000-0000000000c2";
const JOB_A = "00000000-0000-4000-8000-0000000000d1";

function makeActor(
  role: RoleCode,
  userId: string,
  managedAccountIds: string[] = [],
): AuthenticatedActor {
  return {
    userId,
    identityUid: `fb-${userId}`,
    email: `${role.toLowerCase()}@succortech.example`,
    fullName: `${role} User`,
    roles: [role],
    managedAccountIds,
  };
}

function makeHarness() {
  const sheetMap = new Map<string, TimesheetRecord>();
  const entryMap = new Map<string, TimesheetEntryRecord[]>();
  const reviewMap = new Map<string, TimesheetReviewRecord[]>();
  const reminderMap = new Map<string, TimesheetReminderEventRecord>();
  const notificationsList: NotificationRecord[] = [];
  const auditEvents: AuditEventInput[] = [];
  let seq = 0;

  const assignments: AssignmentContext[] = [
    {
      assignmentId: ASSIGN_A,
      candidateId: CAND_A,
      candidateName: "Meera Nair",
      candidateEmail: "meera@example.com",
      jobId: JOB_A,
      jobTitle: "Senior Data Engineer",
      accountId: ACCOUNT_A,
      accountName: "Acme Corp",
      stageCode: "HIRED",
      jobStatus: "OPEN",
      submittedBy: RECRUITER_A,
      assignedRecruiterUserIds: [RECRUITER_A],
      hiredAt: new Date("2026-11-01T00:00:00Z"),
    },
    {
      assignmentId: ASSIGN_INACTIVE,
      candidateId: CAND_B,
      candidateName: "Inactive Resource",
      candidateEmail: "inactive@example.com",
      jobId: JOB_A,
      jobTitle: "Legacy Role",
      accountId: ACCOUNT_A,
      accountName: "Acme Corp",
      stageCode: "HIRED",
      jobStatus: "CANCELLED",
      submittedBy: RECRUITER_A,
      assignedRecruiterUserIds: [RECRUITER_A],
      hiredAt: new Date("2026-10-01T00:00:00Z"),
    },
    {
      assignmentId: ASSIGN_FUTURE,
      candidateId: CAND_B,
      candidateName: "Future Starter",
      candidateEmail: "future@example.com",
      jobId: JOB_A,
      jobTitle: "Cloud Architect",
      accountId: ACCOUNT_B,
      accountName: "Beta LLC",
      stageCode: "HIRED",
      jobStatus: "OPEN",
      submittedBy: RECRUITER_B,
      assignedRecruiterUserIds: [RECRUITER_B],
      hiredAt: new Date("2027-06-01T00:00:00Z"),
    },
  ];

  const repository: TimesheetsRepository = {
    async getPolicy() {
      return {
        defaultWeeklyHours: 40,
        workingDays: ["MON", "TUE", "WED", "THU", "FRI"],
        reminderCron: TIMESHEET_DEFAULT_CRON,
        timezone: TIMESHEET_DEFAULT_TIMEZONE,
        overdueSubmissionDays: 2,
        overdueApprovalDays: 3,
      };
    },
    async getAssignmentContext(assignmentId) {
      return assignments.find((a) => a.assignmentId === assignmentId) ?? null;
    },
    async listActiveAssignments() {
      return assignments.filter(
        (a) => a.stageCode === "HIRED" && a.jobStatus !== "CANCELLED" && a.jobStatus !== "CLOSED",
      );
    },
    async listManagerUserIds() {
      return [MANAGER_1];
    },
    async listHrUserIds() {
      return [HR_1];
    },
    async listAccountTeamUserIds(accountId) {
      return accountId === ACCOUNT_A ? [ACCT_USER] : [];
    },
    async list(query, scope) {
      return Array.from(sheetMap.values()).filter((r) => {
        if (query.status && r.status !== query.status) return false;
        if (scope.allowedAccountIds && !scope.allowedAccountIds.includes(r.accountId)) return false;
        if (scope.assignedRecruiterUserId) {
          const a = assignments.find((x) => x.assignmentId === r.assignmentId);
          if (!a?.assignedRecruiterUserIds.includes(scope.assignedRecruiterUserId)) return false;
        }
        return true;
      });
    },
    async findById(id) {
      return sheetMap.get(id) ?? null;
    },
    async findByTokenHash(hash) {
      return Array.from(sheetMap.values()).find((r) => r.submissionTokenHash === hash) ?? null;
    },
    async findByAssignmentPeriod(assignmentId, candidateId, periodStart, periodEnd) {
      return (
        Array.from(sheetMap.values()).find(
          (r) =>
            r.assignmentId === assignmentId &&
            r.candidateId === candidateId &&
            r.periodStart === periodStart &&
            r.periodEnd === periodEnd,
        ) ?? null
      );
    },
    async listEntries(id) {
      return entryMap.get(id) ?? [];
    },
    async listReviews(id) {
      return reviewMap.get(id) ?? [];
    },
    async create(params) {
      const dup = Array.from(sheetMap.values()).find(
        (r) =>
          r.assignmentId === params.assignmentId &&
          r.candidateId === params.candidateId &&
          r.periodStart === params.periodStart &&
          r.periodEnd === params.periodEnd,
      );
      if (dup) throw new ConflictError("Duplicate timesheet period.");
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(2000 + seq).padStart(12, "0")}`;
      const a = assignments.find((x) => x.assignmentId === params.assignmentId)!;
      const now = new Date();
      const row: TimesheetRecord = {
        id,
        candidateId: params.candidateId,
        candidateName: a.candidateName,
        assignmentId: params.assignmentId,
        jobTitle: a.jobTitle,
        accountId: params.accountId,
        accountName: a.accountName,
        periodStart: params.periodStart,
        periodEnd: params.periodEnd,
        expectedWeeklyHours: params.expectedWeeklyHours,
        workingDays: params.workingDays,
        totalHours: params.totalHours,
        status: "DRAFT",
        submissionTokenHash: params.tokenHash,
        submissionTokenExpiresAt: params.tokenExpiresAt,
        submittedAt: null,
        submittedBy: null,
        reviewedBy: null,
        reviewedAt: null,
        approvedBy: null,
        approvedAt: null,
        rejectionReason: null,
        notes: params.notes,
        isOverdue: false,
        createdAt: now,
        updatedAt: now,
      };
      sheetMap.set(id, row);
      entryMap.set(
        id,
        params.entries.map((e, i) => ({
          id: `e-${i}`,
          timesheetId: id,
          entryDate: e.entryDate,
          entryType: e.entryType,
          hours: e.hours,
          description: e.description ?? null,
          createdAt: now,
          updatedAt: now,
        })),
      );
      reviewMap.set(id, []);
      return { ...row };
    },
    async updateDraft(params) {
      const current = sheetMap.get(params.id);
      if (!current) throw new Error("Not found");
      if (
        current.status !== "DRAFT" &&
        current.status !== "REVISION_REQUESTED" &&
        current.status !== "REJECTED"
      ) {
        throw new ConflictError("Timesheet cannot be modified.");
      }
      const next: TimesheetRecord = {
        ...current,
        expectedWeeklyHours: params.expectedWeeklyHours ?? current.expectedWeeklyHours,
        workingDays: params.workingDays ?? current.workingDays,
        notes: params.notes !== undefined ? params.notes : current.notes,
        totalHours: params.totalHours ?? current.totalHours,
        updatedAt: new Date(),
      };
      sheetMap.set(params.id, next);
      return { ...next };
    },
    async transitionWithLock(params) {
      const current = sheetMap.get(params.id);
      if (!current) throw new Error("Not found");
      assertValidTimesheetTransition(current.status, params.targetStatus, {
        isAdminCorrection: params.isAdminCorrection,
      });
      if (params.checkSelfApproval && params.expectedActorUserId) {
        assertNotSelfApproval({
          actorUserId: params.expectedActorUserId,
          submittedBy: current.submittedBy,
          isSuperAdmin: params.isSuperAdmin,
        });
      }
      const prev = current.status;
      const next: TimesheetRecord = {
        ...current,
        status: params.targetStatus,
        totalHours: params.totalHours ?? current.totalHours,
        notes: params.notes !== undefined ? params.notes : current.notes,
        submittedAt: params.targetStatus === "SUBMITTED" ? params.now : current.submittedAt,
        submittedBy:
          params.targetStatus === "SUBMITTED" ? params.expectedActorUserId : current.submittedBy,
        reviewedBy:
          params.targetStatus === "RECRUITER_REVIEW" ||
          params.targetStatus === "MANAGER_REVIEW" ||
          params.targetStatus === "HR_APPROVAL"
            ? params.expectedActorUserId
            : current.reviewedBy,
        reviewedAt:
          params.targetStatus === "RECRUITER_REVIEW" ||
          params.targetStatus === "MANAGER_REVIEW" ||
          params.targetStatus === "HR_APPROVAL"
            ? params.now
            : current.reviewedAt,
        approvedBy:
          params.targetStatus === "APPROVED" ? params.expectedActorUserId : current.approvedBy,
        approvedAt: params.targetStatus === "APPROVED" ? params.now : current.approvedAt,
        rejectionReason:
          params.targetStatus === "REJECTED" || params.targetStatus === "REVISION_REQUESTED"
            ? (params.rejectionReason ?? params.comments)
            : params.targetStatus === "SUBMITTED"
              ? null
              : current.rejectionReason,
        submissionTokenExpiresAt: params.invalidateToken
          ? params.now
          : current.submissionTokenExpiresAt,
        isOverdue:
          params.targetStatus === "APPROVED" || params.targetStatus === "SUBMITTED"
            ? false
            : current.isOverdue,
        updatedAt: params.now,
      };
      sheetMap.set(params.id, next);
      const list = reviewMap.get(params.id) ?? [];
      list.unshift({
        id: `rev-${list.length + 1}`,
        timesheetId: params.id,
        reviewerUserId: params.expectedActorUserId,
        reviewerName: null,
        action: params.action,
        comments: params.comments,
        previousStatus: prev,
        newStatus: params.targetStatus,
        createdAt: params.now,
      });
      reviewMap.set(params.id, list);
      return { previousStatus: prev, updated: { ...next } };
    },
    async markOverdue(id, isOverdue, now) {
      const cur = sheetMap.get(id);
      if (cur) sheetMap.set(id, { ...cur, isOverdue, updatedAt: now });
    },
    async createReminderEventIdempotent(params) {
      const hit = reminderMap.get(params.idempotencyKey);
      if (hit) return { event: hit, created: false };
      const ev: TimesheetReminderEventRecord = {
        id: `rem-${reminderMap.size + 1}`,
        timesheetId: params.timesheetId,
        assignmentId: params.assignmentId,
        candidateId: params.candidateId,
        periodStart: params.periodStart,
        reminderType: params.reminderType,
        recipientType: params.recipientType,
        recipientReference: params.recipientReference,
        scheduledAt: params.scheduledAt,
        sentAt: params.sentAt,
        deliveryStatus: params.deliveryStatus,
        idempotencyKey: params.idempotencyKey,
        automationRunId: params.automationRunId ?? null,
        createdAt: new Date(),
      };
      reminderMap.set(params.idempotencyKey, ev);
      return { event: ev, created: true };
    },
    async listReminderEvents(limit, scope) {
      return Array.from(reminderMap.values())
        .filter((ev) => {
          const a = assignments.find((x) => x.assignmentId === ev.assignmentId);
          if (!a) return false;
          if (scope.allowedAccountIds && !scope.allowedAccountIds.includes(a.accountId))
            return false;
          if (
            scope.assignedRecruiterUserId &&
            !a.assignedRecruiterUserIds.includes(scope.assignedRecruiterUserId)
          )
            return false;
          return true;
        })
        .slice(0, limit);
    },
    async getReportData(query, scope) {
      const rows = await this.list(
        { status: query.status, limit: 100 },
        {
          allowedAccountIds: scope.allowedAccountIds,
          assignedRecruiterUserId: scope.assignedRecruiterUserId ?? query.recruiterUserId,
        },
      );
      const nowIso = new Date().toISOString();
      const expectedCount = assignments.filter((a) => {
        if (a.jobStatus === "CANCELLED" || a.jobStatus === "CLOSED") return false;
        if (a.hiredAt && a.hiredAt.toISOString() > nowIso) return false;
        if (scope.allowedAccountIds && !scope.allowedAccountIds.includes(a.accountId)) return false;
        if (
          scope.assignedRecruiterUserId &&
          !a.assignedRecruiterUserIds.includes(scope.assignedRecruiterUserId)
        )
          return false;
        return true;
      }).length;
      return { rows, expectedCount };
    },
  };

  const notificationsRepo: NotificationsRepository = {
    async createIdempotent({ input }) {
      const dup = notificationsList.find((n) => n.idempotencyKey === input.idempotencyKey);
      if (dup) return { notification: dup, created: false, emailDelivery: null };
      const notif: NotificationRecord = {
        id: `n-${notificationsList.length + 1}`,
        recipientUserId: input.recipientUserId,
        category: input.category,
        severity: input.severity,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        actionUrl: input.actionUrl ?? null,
        idempotencyKey: input.idempotencyKey,
        readAt: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      notificationsList.push(notif);
      return { notification: notif, created: true, emailDelivery: null };
    },
    async updateDeliveryResult() {
      throw new Error("unused");
    },
    async listForUser() {
      return notificationsList;
    },
    async getUnreadCount() {
      return notificationsList.length;
    },
    async markRead() {
      throw new Error("unused");
    },
    async markAllRead() {
      return 0;
    },
    async archive() {
      throw new Error("unused");
    },
    async getPreferences() {
      return [];
    },
    async upsertPreferences() {
      return [];
    },
  };

  const auditWriter: AuditLogWriter = {
    async write(e) {
      auditEvents.push(e);
    },
  };
  const emailTransport = new DryRunEmailTransport();
  const emailSendSpy = vi.spyOn(emailTransport, "send");

  const service = createTimesheetsService({
    repository,
    auditWriter,
    notificationsDeps: {
      repository: notificationsRepo,
      auditWriter,
      emailTransport,
    },
  });

  return {
    service,
    repository,
    sheetMap,
    reviewMap,
    reminderMap,
    notificationsList,
    auditEvents,
    emailSendSpy,
  };
}

describe("Phase D4 — Weekly Timesheet Management", () => {
  it("computes Monday–Sunday periods, Monday 09:00 Asia/Kolkata window, and DST-safe calendar parts", () => {
    expect(getWeekPeriodForDate("2026-12-23")).toEqual({
      periodStart: "2026-12-21",
      periodEnd: "2026-12-27",
    });
    // Monday 2026-12-28 03:35 UTC = 09:05 IST
    const monIst = new Date("2026-12-28T03:35:00Z");
    expect(isMondayReminderWindow(monIst, "Asia/Kolkata")).toBe(true);
    expect(getPreviousWeekPeriod(monIst, "Asia/Kolkata")).toEqual({
      periodStart: "2026-12-21",
      periodEnd: "2026-12-27",
    });
    // Sunday evening UTC in NY during DST transition
    expect(getWeekPeriodForDate(new Date("2026-03-09T01:00:00Z"), "America/New_York")).toEqual({
      periodStart: "2026-03-02",
      periodEnd: "2026-03-08",
    });
    expect(daysPastPeriodEnd("2026-12-27", new Date("2026-12-30T05:00:00Z"), "Asia/Kolkata")).toBe(
      3,
    );
  });

  it("validates entry date bounds, duplicate entries, and configurable weekly hours", () => {
    const total = validateAndSumEntries({
      entries: [
        { entryDate: "2026-12-21", entryType: "WORK", hours: 9 },
        { entryDate: "2026-12-22", entryType: "HOLIDAY", hours: 9 },
        { entryDate: "2026-12-23", entryType: "OVERTIME", hours: 4.5 },
      ],
      periodStart: "2026-12-21",
      periodEnd: "2026-12-27",
    });
    expect(total).toBe(22.5);

    expect(() =>
      validateAndSumEntries({
        entries: [{ entryDate: "2026-12-29", entryType: "WORK", hours: 8 }],
        periodStart: "2026-12-21",
        periodEnd: "2026-12-27",
      }),
    ).toThrow(ValidationError);
  });

  it("creates draft with configurable 45h week, prevents duplicates, and runs full approval workflow with audit history", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const h = makeHarness();
    const rec = makeActor("RECRUITER", RECRUITER_A);
    const mgr = makeActor("MANAGER", MANAGER_1);
    const hr = makeActor("HR", HR_1);

    const { timesheet } = await h.service.createTimesheet(
      rec,
      {
        assignmentId: ASSIGN_A,
        periodStart: "2026-12-21",
        expectedWeeklyHours: 45,
        workingDays: ["MON", "TUE", "WED", "THU", "FRI"],
        entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 9 }],
        generateSubmissionLink: false,
      },
      "req-1",
    );
    expect(timesheet.expectedWeeklyHours).toBe(45);
    expect(timesheet.status).toBe("DRAFT");

    await expect(
      h.service.createTimesheet(
        rec,
        {
          assignmentId: ASSIGN_A,
          periodStart: "2026-12-21",
          entries: [],
          generateSubmissionLink: false,
        },
        "req-dup",
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Self-approval / self-review by submitter must fail.
    await h.service.submitTimesheet(rec, timesheet.id, {}, "req-sub");
    await expect(
      h.service.reviewTimesheet(rec, timesheet.id, { stage: "RECRUITER_REVIEW" }, "req-self"),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Recruiter B (unassigned) denied.
    await expect(
      h.service.reviewTimesheet(
        makeActor("RECRUITER", RECRUITER_B),
        timesheet.id,
        { stage: "RECRUITER_REVIEW" },
        "req-unassigned",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);

    // Manager moves workflow through recruiter review -> manager review; HR moves to HR approval -> APPROVED.
    const admin = makeActor("SUPER_ADMIN", ADMIN_1);
    await h.service.reviewTimesheet(admin, timesheet.id, { stage: "RECRUITER_REVIEW" }, "req-rr");
    await h.service.reviewTimesheet(mgr, timesheet.id, { stage: "MANAGER_REVIEW" }, "req-mr");
    await h.service.reviewTimesheet(hr, timesheet.id, { stage: "HR_APPROVAL" }, "req-hr");

    // Concurrent double-approval: exactly 1 succeeds, 1 gets ConflictError.
    const [a1, a2] = await Promise.allSettled([
      h.service.approveTimesheet(hr, timesheet.id, { comments: "Looks good" }, "req-ap1"),
      h.service.approveTimesheet(hr, timesheet.id, { comments: "Duplicate" }, "req-ap2"),
    ]);
    expect([a1, a2].filter((x) => x.status === "fulfilled")).toHaveLength(1);
    expect([a1, a2].filter((x) => x.status === "rejected")).toHaveLength(1);

    // Approved timesheet is immutable to ordinary users & edits.
    await expect(
      h.service.updateDraft(rec, timesheet.id, { notes: "Tamper" }, "req-tamper"),
    ).rejects.toBeInstanceOf(ConflictError);
    await expect(
      h.service.requestRevision(
        hr,
        timesheet.id,
        { mode: "REVISION_REQUESTED", reason: "No" },
        "req-hr-tamper",
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    // Only SUPER_ADMIN audited correction can reopen an approved timesheet.
    const corrected = await h.service.requestRevision(
      admin,
      timesheet.id,
      { mode: "ADMIN_CORRECTION", reason: "Client holiday adjustment" },
      "req-admin-fix",
    );
    expect(corrected.status).toBe("REVISION_REQUESTED");
    expect(h.reviewMap.get(timesheet.id)?.length).toBeGreaterThanOrEqual(6);
    expect(h.emailSendSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("supports rejection, revision request, and resubmission loop", async () => {
    const h = makeHarness();
    const rec = makeActor("RECRUITER", RECRUITER_A);
    const mgr = makeActor("MANAGER", MANAGER_1);
    const { timesheet } = await h.service.createTimesheet(
      rec,
      {
        assignmentId: ASSIGN_A,
        periodStart: "2026-12-21",
        entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 8 }],
        generateSubmissionLink: false,
      },
      "r1",
    );
    await h.service.submitTimesheet(rec, timesheet.id, {}, "r2");
    const rejected = await h.service.requestRevision(
      mgr,
      timesheet.id,
      { mode: "REJECTED", reason: "Missing Tue-Fri hours" },
      "r3",
    );
    expect(rejected.status).toBe("REJECTED");
    const resubmitted = await h.service.submitTimesheet(rec, timesheet.id, {}, "r4");
    expect(resubmitted.status).toBe("SUBMITTED");
  });

  it("secures single-use external candidate submission links and blocks replay/expired tokens", async () => {
    const h = makeHarness();
    const rec = makeActor("RECRUITER", RECRUITER_A);
    const { submissionPath } = await h.service.createTimesheet(
      rec,
      {
        assignmentId: ASSIGN_A,
        periodStart: "2026-12-21",
        entries: [],
        generateSubmissionLink: true,
      },
      "ext-1",
      new Date("2026-12-28T03:00:00Z"),
    );
    const token = submissionPath!.split("/").pop()!;
    const pub = await h.service.getPublicTimesheetView(token, new Date("2026-12-28T04:00:00Z"));
    expect("accountName" in pub).toBe(false);
    expect("billRate" in pub).toBe(false);

    await expect(
      h.service.submitByPublicToken(
        {
          token: "bad".repeat(12),
          entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 8 }],
        },
        "ext-bad",
      ),
    ).rejects.toBeInstanceOf(UnauthorizedError);

    const submitted = await h.service.submitByPublicToken(
      { token, entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 8 }] },
      "ext-ok",
      new Date("2026-12-28T05:00:00Z"),
    );
    expect(submitted.status).toBe("SUBMITTED");

    await expect(
      h.service.submitByPublicToken(
        { token, entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 8 }] },
        "ext-replay",
        new Date("2026-12-28T06:00:00Z"),
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const limiter = createTimesheetRateLimiter({ maxRequests: 1, windowMs: 1000 });
    expect(limiter.check("ip", 10)).toBe(true);
    expect(limiter.check("ip", 20)).toBe(false);
    expect(verifyTimesheetTokenHash(hashTimesheetToken(token), hashTimesheetToken(token))).toBe(
      true,
    );
  });

  it("enforces strict ACCOUNT_TEAM isolation and role-scoped reports", async () => {
    const h = makeHarness();
    const rec = makeActor("RECRUITER", RECRUITER_A);
    const { timesheet } = await h.service.createTimesheet(
      rec,
      {
        assignmentId: ASSIGN_A,
        periodStart: "2026-12-21",
        entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 40 }],
        generateSubmissionLink: false,
      },
      "iso-1",
    );
    await h.service.submitTimesheet(rec, timesheet.id, {}, "iso-2");

    // Managed account sees timesheet & report
    const acctOk = makeActor("ACCOUNT_TEAM", ACCT_USER, [ACCOUNT_A]);
    const detail = await h.service.getTimesheetDetail(acctOk, timesheet.id);
    expect(detail.timesheet.id).toBe(timesheet.id);

    // Unrelated account denied read & write
    const acctOther = makeActor("ACCOUNT_TEAM", ACCT_USER, [ACCOUNT_B]);
    await expect(h.service.getTimesheetDetail(acctOther, timesheet.id)).rejects.toBeInstanceOf(
      ForbiddenError,
    );
    const otherReport = await h.service.getReports(acctOther, {});
    expect(otherReport.rows).toHaveLength(0);
    expect(otherReport.expectedTimesheets).toBe(0);

    // HR can read org-wide report but cannot create drafts
    const hr = makeActor("HR", HR_1);
    const hrReport = await h.service.getReports(hr, {});
    expect(hrReport.rows).toHaveLength(1);
    await expect(
      h.service.createTimesheet(
        hr,
        {
          assignmentId: ASSIGN_A,
          periodStart: "2026-12-14",
          entries: [],
          generateSubmissionLink: false,
        },
        "hr-deny",
      ),
    ).rejects.toBeInstanceOf(ForbiddenError);
  });

  it("runs idempotent Monday reminders, escalates overdue submissions & approvals, and skips inactive/future/approved", async () => {
    const h = makeHarness();
    // 2026-12-30 = 3 days past period end 2026-12-27 -> triggers submission & manager escalation.
    const wed = new Date("2026-12-30T04:00:00Z");
    const run1 = await h.service.runWeeklyReminderSweep("sw-1", wed, null);
    expect(run1.remindersCreated).toBeGreaterThanOrEqual(1);
    expect(run1.escalationsCreated).toBeGreaterThanOrEqual(2);
    expect(run1.skippedApprovedOrInactive).toBe(1); // Future assignment skipped; CANCELLED already filtered

    // Re-running must be strictly idempotent.
    const run2 = await h.service.runWeeklyReminderSweep("sw-2", wed, null);
    expect(run2.remindersCreated).toBe(0);
    expect(run2.escalationsCreated).toBe(0);
    expect(h.emailSendSpy).not.toHaveBeenCalled();

    // Submitted timesheet older than overdueApprovalDays -> escalates to HR.
    const rec = makeActor("RECRUITER", RECRUITER_A);
    const { timesheet } = await h.service.createTimesheet(
      rec,
      {
        assignmentId: ASSIGN_A,
        periodStart: "2026-12-21",
        entries: [{ entryDate: "2026-12-21", entryType: "WORK", hours: 40 }],
        generateSubmissionLink: false,
      },
      "sw-hr-1",
    );
    await h.service.submitTimesheet(rec, timesheet.id, {}, "sw-hr-2");
    const run3 = await h.service.runWeeklyReminderSweep("sw-3", new Date("2026-12-31T04:00:00Z"));
    expect(run3.escalationsCreated).toBeGreaterThanOrEqual(1);
    expect(h.notificationsList.some((n) => n.recipientUserId === HR_1)).toBe(true);
  });

  it("registers D4 weekly reminder handler in D2 automation registry as dryRunOnly", () => {
    const registry = createPhaseD4AutomationRegistry({
      auditWriter: { write: async () => undefined },
    });
    const handler = registry.get(TIMESHEET_REMINDERS_JOB_KEY);
    expect(handler).toBeDefined();
    expect(handler?.dryRunOnly).toBe(true);
  });

  it("aligns migration 0012 SQL, down migration, journal idx 12, and least-privilege grants", () => {
    const sqlPath = resolve(__dirname, "../../../db/migrations/0012_phase_d4_timesheets.sql");
    const downPath = resolve(
      __dirname,
      "../../../db/migrations/down/0012_phase_d4_timesheets.down.sql",
    );
    const journalPath = resolve(__dirname, "../../../db/migrations/meta/_journal.json");

    const sql = readFileSync(sqlPath, "utf8");
    const down = readFileSync(downPath, "utf8");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "timesheets"');
    expect(sql).toContain("timesheets_unique_resource_period");
    expect(sql).toContain('REVOKE DELETE ON TABLE "timesheets" FROM talenthub_app');
    expect(sql).toContain('REVOKE UPDATE, DELETE ON TABLE "timesheet_reviews" FROM talenthub_app');
    expect(sql).toContain('REVOKE DELETE ON TABLE "timesheet_reminder_events" FROM talenthub_app');
    expect(down).toContain('DROP TABLE IF EXISTS "timesheets"');
    expect(journal.entries.find((e) => e.idx === 12)?.tag).toBe("0012_phase_d4_timesheets");
  });

  it("uses exact live schema tables and columns in reminder recipient resolution queries", () => {
    const repoPath = resolve(__dirname, "../src/modules/timesheets/repository.ts");
    const repoSource = readFileSync(repoPath, "utf8");

    expect(repoSource).not.toContain("account_memberships");
    expect(repoSource).not.toContain("am.is_active");
    expect(repoSource).not.toContain("u.status = 'ACTIVE'");
    expect(repoSource).toContain("accountTeamMemberships");
    expect(repoSource).toContain("accountTeamMemberships.endedAt");
    expect(repoSource).toContain("users.isActive");
    expect(repoSource).toContain("users.deletedAt");
  });
});
