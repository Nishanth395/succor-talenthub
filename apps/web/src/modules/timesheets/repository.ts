import "server-only";

import { and, asc, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  accounts,
  accountTeamMemberships,
  candidates,
  jobAssignments,
  jobs,
  organizationSettings,
  roles,
  submissions,
  timesheetEntries,
  timesheetReminderEvents,
  timesheetReviews,
  timesheets,
  userRoles,
  users,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import {
  type ListTimesheetsQuery,
  type TimesheetEntryInput,
  type TimesheetEntryType,
  type TimesheetPolicy,
  timesheetPolicySchema,
  type TimesheetRecipientType,
  type TimesheetReminderDeliveryStatus,
  type TimesheetReminderType,
  type TimesheetReportsQuery,
  type TimesheetReviewAction,
  type TimesheetStatus,
} from "@/modules/timesheets/schemas";
import {
  assertNotSelfApproval,
  assertValidTimesheetTransition,
} from "@/modules/timesheets/transitions";

export interface AssignmentContext {
  assignmentId: string;
  candidateId: string;
  candidateName: string;
  candidateEmail: string | null;
  jobId: string;
  jobTitle: string;
  accountId: string;
  accountName: string;
  stageCode: string;
  jobStatus: string;
  submittedBy: string;
  assignedRecruiterUserIds: string[];
  hiredAt: Date | null;
}

export interface TimesheetRecord {
  id: string;
  candidateId: string;
  candidateName: string | null;
  assignmentId: string;
  jobTitle: string | null;
  accountId: string;
  accountName: string | null;
  periodStart: string;
  periodEnd: string;
  expectedWeeklyHours: number;
  workingDays: string[];
  totalHours: number;
  status: TimesheetStatus;
  submissionTokenHash: string | null;
  submissionTokenExpiresAt: Date | null;
  submittedAt: Date | null;
  submittedBy: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  rejectionReason: string | null;
  notes: string | null;
  isOverdue: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface TimesheetEntryRecord {
  id: string;
  timesheetId: string;
  entryDate: string;
  entryType: TimesheetEntryType;
  hours: number;
  description: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface TimesheetReviewRecord {
  id: string;
  timesheetId: string;
  reviewerUserId: string | null;
  reviewerName: string | null;
  action: TimesheetReviewAction;
  comments: string | null;
  previousStatus: TimesheetStatus;
  newStatus: TimesheetStatus;
  createdAt: Date;
}

export interface TimesheetReminderEventRecord {
  id: string;
  timesheetId: string | null;
  assignmentId: string;
  candidateId: string;
  periodStart: string;
  reminderType: TimesheetReminderType;
  recipientType: TimesheetRecipientType;
  recipientReference: string;
  scheduledAt: Date;
  sentAt: Date | null;
  deliveryStatus: TimesheetReminderDeliveryStatus;
  idempotencyKey: string;
  automationRunId: string | null;
  createdAt: Date;
}

export interface TimesheetScopeFilter {
  allowedAccountIds?: string[];
  assignedRecruiterUserId?: string;
}

export interface TimesheetsRepository {
  getPolicy(): Promise<TimesheetPolicy>;
  getAssignmentContext(assignmentId: string): Promise<AssignmentContext | null>;
  listActiveAssignments(): Promise<AssignmentContext[]>;
  listManagerUserIds(): Promise<string[]>;
  listHrUserIds(): Promise<string[]>;
  listAccountTeamUserIds(accountId: string): Promise<string[]>;
  list(query: ListTimesheetsQuery, scope: TimesheetScopeFilter): Promise<TimesheetRecord[]>;
  findById(id: string): Promise<TimesheetRecord | null>;
  findByTokenHash(tokenHash: string): Promise<TimesheetRecord | null>;
  findByAssignmentPeriod(
    assignmentId: string,
    candidateId: string,
    periodStart: string,
    periodEnd: string,
  ): Promise<TimesheetRecord | null>;
  listEntries(timesheetId: string): Promise<TimesheetEntryRecord[]>;
  listReviews(timesheetId: string): Promise<TimesheetReviewRecord[]>;
  create(params: {
    candidateId: string;
    assignmentId: string;
    accountId: string;
    periodStart: string;
    periodEnd: string;
    expectedWeeklyHours: number;
    workingDays: string[];
    totalHours: number;
    notes: string | null;
    entries: TimesheetEntryInput[];
    tokenHash: string | null;
    tokenExpiresAt: Date | null;
  }): Promise<TimesheetRecord>;
  updateDraft(params: {
    id: string;
    expectedWeeklyHours?: number;
    workingDays?: string[];
    notes?: string | null;
    entries?: TimesheetEntryInput[];
    totalHours?: number;
  }): Promise<TimesheetRecord>;
  transitionWithLock(params: {
    id: string;
    expectedActorUserId: string | null;
    isSuperAdmin: boolean;
    targetStatus: TimesheetStatus;
    action: TimesheetReviewAction;
    comments: string | null;
    rejectionReason?: string | null;
    invalidateToken?: boolean;
    entries?: TimesheetEntryInput[];
    totalHours?: number;
    notes?: string | null;
    now: Date;
    isAdminCorrection?: boolean;
    checkSelfApproval?: boolean;
  }): Promise<{ previousStatus: TimesheetStatus; updated: TimesheetRecord }>;
  markOverdue(id: string, isOverdue: boolean, now: Date): Promise<void>;
  createReminderEventIdempotent(params: {
    timesheetId: string | null;
    assignmentId: string;
    candidateId: string;
    periodStart: string;
    reminderType: TimesheetReminderType;
    recipientType: TimesheetRecipientType;
    recipientReference: string;
    scheduledAt: Date;
    sentAt: Date | null;
    deliveryStatus: TimesheetReminderDeliveryStatus;
    idempotencyKey: string;
    automationRunId?: string | null;
  }): Promise<{ event: TimesheetReminderEventRecord; created: boolean }>;
  listReminderEvents(
    limit: number,
    scope: TimesheetScopeFilter,
  ): Promise<TimesheetReminderEventRecord[]>;
  getReportData(
    query: TimesheetReportsQuery,
    scope: TimesheetScopeFilter,
  ): Promise<{
    rows: TimesheetRecord[];
    expectedCount: number;
  }>;
}

function mapTimesheet(
  row: typeof timesheets.$inferSelect,
  joins?: {
    candidateName?: string | null;
    jobTitle?: string | null;
    accountName?: string | null;
  },
): TimesheetRecord {
  return {
    ...row,
    expectedWeeklyHours: Number(row.expectedWeeklyHours),
    totalHours: Number(row.totalHours),
    status: row.status as TimesheetStatus,
    candidateName: joins?.candidateName ?? null,
    jobTitle: joins?.jobTitle ?? null,
    accountName: joins?.accountName ?? null,
  };
}

function mapEntry(row: typeof timesheetEntries.$inferSelect): TimesheetEntryRecord {
  return {
    ...row,
    entryType: row.entryType as TimesheetEntryType,
    hours: Number(row.hours),
  };
}

function mapReminder(
  row: typeof timesheetReminderEvents.$inferSelect,
): TimesheetReminderEventRecord {
  return {
    ...row,
    reminderType: row.reminderType as TimesheetReminderType,
    recipientType: row.recipientType as TimesheetRecipientType,
    deliveryStatus: row.deliveryStatus as TimesheetReminderDeliveryStatus,
  };
}

export function createDrizzleTimesheetsRepository(): TimesheetsRepository {
  async function loadAssignedRecruiters(jobId: string): Promise<string[]> {
    const db = getDb();
    const rows = await db
      .select({ userId: jobAssignments.userId })
      .from(jobAssignments)
      .where(and(eq(jobAssignments.jobId, jobId), sql`${jobAssignments.unassignedAt} IS NULL`));
    return rows.map((r) => r.userId);
  }

  return {
    async getPolicy() {
      const db = getDb();
      const [row] = await db
        .select({ value: organizationSettings.value })
        .from(organizationSettings)
        .where(eq(organizationSettings.key, "timesheet_policy"))
        .limit(1);
      const parsed = timesheetPolicySchema.safeParse(row?.value ?? {});
      return parsed.success ? parsed.data : timesheetPolicySchema.parse({});
    },

    async getAssignmentContext(assignmentId) {
      const db = getDb();
      const [row] = await db
        .select({
          assignmentId: submissions.id,
          candidateId: submissions.candidateId,
          candidateName: candidates.fullName,
          candidateEmail: candidates.primaryEmail,
          jobId: submissions.jobId,
          jobTitle: jobs.title,
          accountId: jobs.accountId,
          accountName: accounts.name,
          stageCode: submissions.stageCode,
          jobStatus: jobs.status,
          submittedBy: submissions.submittedBy,
          hiredAt: submissions.closedAt,
        })
        .from(submissions)
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(jobs.accountId, accounts.id))
        .where(eq(submissions.id, assignmentId))
        .limit(1);
      if (!row) return null;
      const assigned = await loadAssignedRecruiters(row.jobId);
      const allRecruiters = Array.from(new Set([row.submittedBy, ...assigned]));
      return { ...row, assignedRecruiterUserIds: allRecruiters };
    },

    async listActiveAssignments() {
      const db = getDb();
      const rows = await db
        .select({
          assignmentId: submissions.id,
          candidateId: submissions.candidateId,
          candidateName: candidates.fullName,
          candidateEmail: candidates.primaryEmail,
          jobId: submissions.jobId,
          jobTitle: jobs.title,
          accountId: jobs.accountId,
          accountName: accounts.name,
          stageCode: submissions.stageCode,
          jobStatus: jobs.status,
          submittedBy: submissions.submittedBy,
          hiredAt: submissions.closedAt,
        })
        .from(submissions)
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(jobs.accountId, accounts.id))
        .where(
          and(
            eq(submissions.stageCode, "HIRED"),
            sql`${jobs.status} NOT IN ('CANCELLED', 'CLOSED')`,
          ),
        );

      const results: AssignmentContext[] = [];
      for (const row of rows) {
        const assigned = await loadAssignedRecruiters(row.jobId);
        results.push({
          ...row,
          assignedRecruiterUserIds: Array.from(new Set([row.submittedBy, ...assigned])),
        });
      }
      return results;
    },

    async listManagerUserIds() {
      const db = getDb();
      const rows = await db
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .innerJoin(users, eq(users.id, userRoles.userId))
        .where(and(eq(roles.code, "MANAGER"), eq(users.isActive, true), isNull(users.deletedAt)));
      return rows.map((r) => r.userId);
    },

    async listHrUserIds() {
      const db = getDb();
      const rows = await db
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .innerJoin(users, eq(users.id, userRoles.userId))
        .where(and(eq(roles.code, "HR"), eq(users.isActive, true), isNull(users.deletedAt)));
      return rows.map((r) => r.userId);
    },

    async listAccountTeamUserIds(accountId) {
      const db = getDb();
      const rows = await db
        .select({ userId: accountTeamMemberships.userId })
        .from(accountTeamMemberships)
        .innerJoin(users, eq(users.id, accountTeamMemberships.userId))
        .where(
          and(
            eq(accountTeamMemberships.accountId, accountId),
            isNull(accountTeamMemberships.endedAt),
            eq(users.isActive, true),
            isNull(users.deletedAt),
          ),
        );
      return rows.map((r) => r.userId);
    },

    async list(query, scope) {
      const db = getDb();
      const conditions = [];
      if (query.status) conditions.push(eq(timesheets.status, query.status));
      if (query.periodStart) conditions.push(gte(timesheets.periodStart, query.periodStart));
      if (query.periodEnd) conditions.push(lte(timesheets.periodEnd, query.periodEnd));
      if (query.candidateId) conditions.push(eq(timesheets.candidateId, query.candidateId));
      if (query.accountId) conditions.push(eq(timesheets.accountId, query.accountId));
      if (query.assignmentId) conditions.push(eq(timesheets.assignmentId, query.assignmentId));
      if (query.overdueOnly === "true") conditions.push(eq(timesheets.isOverdue, true));

      if (scope.allowedAccountIds !== undefined) {
        if (scope.allowedAccountIds.length === 0) return [];
        conditions.push(inArray(timesheets.accountId, scope.allowedAccountIds));
      }
      if (scope.assignedRecruiterUserId) {
        conditions.push(
          sql`EXISTS (
            SELECT 1 FROM submissions s
            LEFT JOIN job_assignments ja ON ja.job_id = s.job_id AND ja.unassigned_at IS NULL
            WHERE s.id = ${timesheets.assignmentId}
              AND (s.submitted_by = ${scope.assignedRecruiterUserId} OR ja.user_id = ${scope.assignedRecruiterUserId})
          )`,
        );
      }

      const rows = await db
        .select({
          ts: timesheets,
          candidateName: candidates.fullName,
          jobTitle: jobs.title,
          accountName: accounts.name,
        })
        .from(timesheets)
        .innerJoin(candidates, eq(timesheets.candidateId, candidates.id))
        .innerJoin(submissions, eq(timesheets.assignmentId, submissions.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(timesheets.accountId, accounts.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(timesheets.periodStart), desc(timesheets.updatedAt))
        .limit(query.limit);

      return rows.map((r) =>
        mapTimesheet(r.ts, {
          candidateName: r.candidateName,
          jobTitle: r.jobTitle,
          accountName: r.accountName,
        }),
      );
    },

    async findById(id) {
      const db = getDb();
      const [row] = await db
        .select({
          ts: timesheets,
          candidateName: candidates.fullName,
          jobTitle: jobs.title,
          accountName: accounts.name,
        })
        .from(timesheets)
        .innerJoin(candidates, eq(timesheets.candidateId, candidates.id))
        .innerJoin(submissions, eq(timesheets.assignmentId, submissions.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(timesheets.accountId, accounts.id))
        .where(eq(timesheets.id, id))
        .limit(1);
      return row
        ? mapTimesheet(row.ts, {
            candidateName: row.candidateName,
            jobTitle: row.jobTitle,
            accountName: row.accountName,
          })
        : null;
    },

    async findByTokenHash(tokenHash) {
      const db = getDb();
      const [row] = await db
        .select({
          ts: timesheets,
          candidateName: candidates.fullName,
          jobTitle: jobs.title,
          accountName: accounts.name,
        })
        .from(timesheets)
        .innerJoin(candidates, eq(timesheets.candidateId, candidates.id))
        .innerJoin(submissions, eq(timesheets.assignmentId, submissions.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(timesheets.accountId, accounts.id))
        .where(eq(timesheets.submissionTokenHash, tokenHash))
        .limit(1);
      return row
        ? mapTimesheet(row.ts, {
            candidateName: row.candidateName,
            jobTitle: row.jobTitle,
            accountName: row.accountName,
          })
        : null;
    },

    async findByAssignmentPeriod(assignmentId, candidateId, periodStart, periodEnd) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(timesheets)
        .where(
          and(
            eq(timesheets.assignmentId, assignmentId),
            eq(timesheets.candidateId, candidateId),
            eq(timesheets.periodStart, periodStart),
            eq(timesheets.periodEnd, periodEnd),
          ),
        )
        .limit(1);
      return row ? mapTimesheet(row) : null;
    },

    async listEntries(timesheetId) {
      const db = getDb();
      const rows = await db
        .select()
        .from(timesheetEntries)
        .where(eq(timesheetEntries.timesheetId, timesheetId))
        .orderBy(asc(timesheetEntries.entryDate), asc(timesheetEntries.entryType));
      return rows.map(mapEntry);
    },

    async listReviews(timesheetId) {
      const db = getDb();
      const rows = await db
        .select({
          rev: timesheetReviews,
          reviewerName: users.fullName,
        })
        .from(timesheetReviews)
        .leftJoin(users, eq(timesheetReviews.reviewerUserId, users.id))
        .where(eq(timesheetReviews.timesheetId, timesheetId))
        .orderBy(desc(timesheetReviews.createdAt));
      return rows.map((r) => ({
        ...r.rev,
        action: r.rev.action as TimesheetReviewAction,
        previousStatus: r.rev.previousStatus as TimesheetStatus,
        newStatus: r.rev.newStatus as TimesheetStatus,
        reviewerName: r.reviewerName ?? null,
      }));
    },

    async create(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(timesheets)
          .values({
            candidateId: params.candidateId,
            assignmentId: params.assignmentId,
            accountId: params.accountId,
            periodStart: params.periodStart,
            periodEnd: params.periodEnd,
            expectedWeeklyHours: params.expectedWeeklyHours.toFixed(2),
            workingDays: params.workingDays,
            totalHours: params.totalHours.toFixed(2),
            status: "DRAFT",
            submissionTokenHash: params.tokenHash,
            submissionTokenExpiresAt: params.tokenExpiresAt,
            notes: params.notes,
          })
          .onConflictDoNothing()
          .returning();

        if (!inserted) {
          throw new ConflictError(
            "A timesheet already exists for this resource, assignment, and weekly period.",
          );
        }

        if (params.entries.length > 0) {
          await tx.insert(timesheetEntries).values(
            params.entries.map((e) => ({
              timesheetId: inserted.id,
              entryDate: e.entryDate,
              entryType: e.entryType,
              hours: e.hours.toFixed(2),
              description: e.description ?? null,
            })),
          );
        }
        return mapTimesheet(inserted);
      });
    },

    async updateDraft(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(timesheets)
          .where(eq(timesheets.id, params.id))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Timesheet not found.");

        const status = current.status as TimesheetStatus;
        if (status !== "DRAFT" && status !== "REVISION_REQUESTED" && status !== "REJECTED") {
          throw new ConflictError(
            `Timesheet in status ${status} cannot be modified. Request a revision first.`,
          );
        }

        if (params.entries !== undefined) {
          await tx.delete(timesheetEntries).where(eq(timesheetEntries.timesheetId, params.id));
          if (params.entries.length > 0) {
            await tx.insert(timesheetEntries).values(
              params.entries.map((e) => ({
                timesheetId: params.id,
                entryDate: e.entryDate,
                entryType: e.entryType,
                hours: e.hours.toFixed(2),
                description: e.description ?? null,
              })),
            );
          }
        }

        const [updated] = await tx
          .update(timesheets)
          .set({
            ...(params.expectedWeeklyHours !== undefined
              ? { expectedWeeklyHours: params.expectedWeeklyHours.toFixed(2) }
              : {}),
            ...(params.workingDays !== undefined ? { workingDays: params.workingDays } : {}),
            ...(params.notes !== undefined ? { notes: params.notes } : {}),
            ...(params.totalHours !== undefined
              ? { totalHours: params.totalHours.toFixed(2) }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(timesheets.id, params.id))
          .returning();
        if (!updated) throw new NotFoundError("Timesheet not found.");
        return mapTimesheet(updated);
      });
    },

    async transitionWithLock(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(timesheets)
          .where(eq(timesheets.id, params.id))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Timesheet not found.");

        const previousStatus = current.status as TimesheetStatus;
        assertValidTimesheetTransition(previousStatus, params.targetStatus, {
          isAdminCorrection: params.isAdminCorrection,
        });

        if (params.checkSelfApproval && params.expectedActorUserId) {
          assertNotSelfApproval({
            actorUserId: params.expectedActorUserId,
            submittedBy: current.submittedBy,
            isSuperAdmin: params.isSuperAdmin,
          });
        }

        if (params.entries !== undefined) {
          await tx.delete(timesheetEntries).where(eq(timesheetEntries.timesheetId, params.id));
          if (params.entries.length > 0) {
            await tx.insert(timesheetEntries).values(
              params.entries.map((e) => ({
                timesheetId: params.id,
                entryDate: e.entryDate,
                entryType: e.entryType,
                hours: e.hours.toFixed(2),
                description: e.description ?? null,
              })),
            );
          }
        }

        const patch: Partial<typeof timesheets.$inferInsert> = {
          status: params.targetStatus,
          updatedAt: params.now,
        };
        if (params.notes !== undefined) patch.notes = params.notes;
        if (params.totalHours !== undefined) patch.totalHours = params.totalHours.toFixed(2);
        if (params.targetStatus === "SUBMITTED") {
          patch.submittedAt = params.now;
          patch.submittedBy = params.expectedActorUserId;
          patch.isOverdue = false;
          patch.rejectionReason = null;
        }
        if (
          params.targetStatus === "RECRUITER_REVIEW" ||
          params.targetStatus === "MANAGER_REVIEW" ||
          params.targetStatus === "HR_APPROVAL"
        ) {
          patch.reviewedBy = params.expectedActorUserId;
          patch.reviewedAt = params.now;
        }
        if (params.targetStatus === "APPROVED") {
          patch.approvedBy = params.expectedActorUserId;
          patch.approvedAt = params.now;
          patch.isOverdue = false;
        }
        if (params.targetStatus === "REJECTED" || params.targetStatus === "REVISION_REQUESTED") {
          patch.rejectionReason = params.rejectionReason ?? params.comments;
        }
        if (params.invalidateToken) {
          patch.submissionTokenExpiresAt = params.now;
        }

        const [updated] = await tx
          .update(timesheets)
          .set(patch)
          .where(eq(timesheets.id, params.id))
          .returning();
        if (!updated) throw new NotFoundError("Timesheet not found.");

        await tx.insert(timesheetReviews).values({
          timesheetId: params.id,
          reviewerUserId: params.expectedActorUserId,
          action: params.action,
          comments: params.comments,
          previousStatus,
          newStatus: params.targetStatus,
          createdAt: params.now,
        });

        return { previousStatus, updated: mapTimesheet(updated) };
      });
    },

    async markOverdue(id, isOverdue, now) {
      const db = getDb();
      await db.update(timesheets).set({ isOverdue, updatedAt: now }).where(eq(timesheets.id, id));
    },

    async createReminderEventIdempotent(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(timesheetReminderEvents)
        .values({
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
        })
        .onConflictDoNothing({ target: timesheetReminderEvents.idempotencyKey })
        .returning();

      if (inserted) return { event: mapReminder(inserted), created: true };
      const [existing] = await db
        .select()
        .from(timesheetReminderEvents)
        .where(eq(timesheetReminderEvents.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (!existing) throw new Error("Failed to resolve idempotent timesheet reminder event.");
      return { event: mapReminder(existing), created: false };
    },

    async listReminderEvents(limit, scope) {
      const db = getDb();
      const conditions = [];
      if (scope.allowedAccountIds !== undefined) {
        if (scope.allowedAccountIds.length === 0) return [];
        conditions.push(inArray(jobs.accountId, scope.allowedAccountIds));
      }
      if (scope.assignedRecruiterUserId) {
        conditions.push(
          sql`(
            ${submissions.submittedBy} = ${scope.assignedRecruiterUserId}
            OR EXISTS (
              SELECT 1 FROM job_assignments ja
              WHERE ja.job_id = ${submissions.jobId}
                AND ja.unassigned_at IS NULL
                AND ja.user_id = ${scope.assignedRecruiterUserId}
            )
          )`,
        );
      }

      const rows = await db
        .select({ ev: timesheetReminderEvents })
        .from(timesheetReminderEvents)
        .innerJoin(submissions, eq(timesheetReminderEvents.assignmentId, submissions.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(timesheetReminderEvents.scheduledAt))
        .limit(limit);
      return rows.map((r) => mapReminder(r.ev));
    },

    async getReportData(query, scope) {
      const rows = await this.list(
        {
          status: query.status,
          periodStart: query.periodStart,
          periodEnd: query.periodEnd,
          candidateId: query.candidateId,
          accountId: query.accountId,
          assignmentId: query.assignmentId,
          limit: 100,
        },
        {
          allowedAccountIds: scope.allowedAccountIds,
          assignedRecruiterUserId: scope.assignedRecruiterUserId ?? query.recruiterUserId,
        },
      );

      const activeAssignments = await this.listActiveAssignments();
      const nowCutoff = query.periodEnd
        ? `${query.periodEnd}T23:59:59.999Z`
        : new Date().toISOString();
      const scopedExpected = activeAssignments.filter((a) => {
        if (a.hiredAt && a.hiredAt.toISOString() > nowCutoff) return false;
        if (scope.allowedAccountIds && !scope.allowedAccountIds.includes(a.accountId)) {
          return false;
        }
        const recFilter = scope.assignedRecruiterUserId ?? query.recruiterUserId;
        if (recFilter && !a.assignedRecruiterUserIds.includes(recFilter)) return false;
        if (query.accountId && a.accountId !== query.accountId) return false;
        if (query.candidateId && a.candidateId !== query.candidateId) return false;
        if (query.assignmentId && a.assignmentId !== query.assignmentId) return false;
        return true;
      });

      return { rows, expectedCount: scopedExpected.length };
    },
  };
}
