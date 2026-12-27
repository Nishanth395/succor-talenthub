import "server-only";

import { and, desc, eq, isNull, lte } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  candidates,
  interviewConfirmations,
  interviews,
  jobs,
  organizationSettings,
  submissions,
} from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type { ConfirmationStatus, ResponseSource } from "@/modules/interview-confirmations/schemas";

export interface InterviewContext {
  interviewId: string;
  submissionId: string;
  jobId: string;
  accountId: string;
  candidateId: string;
  candidateName: string;
  interviewType: string;
  scheduledAt: Date;
  durationMinutes: number;
  outcome: string;
  recruiterUserId: string;
}

export interface InterviewConfirmationRecord {
  id: string;
  interviewId: string;
  candidateId: string;
  recruiterUserId: string | null;
  confirmationStatus: ConfirmationStatus;
  confirmationTokenHash: string;
  tokenExpiresAt: Date;
  requestedAt: Date;
  respondedAt: Date | null;
  reminderScheduledFor: Date | null;
  reminderSentAt: Date | null;
  responseSource: ResponseSource | null;
  declineReason: string | null;
  idempotencyKey: string;
  createdAt: Date;
  updatedAt: Date;
}

export interface InterviewConfirmationsRepository {
  getOrganizationTimezone(): Promise<string>;
  getInterviewContext(interviewId: string): Promise<InterviewContext | null>;
  listByInterview(interviewId: string): Promise<InterviewConfirmationRecord[]>;
  findByTokenHash(tokenHash: string): Promise<InterviewConfirmationRecord | null>;
  createPending(params: {
    interviewId: string;
    candidateId: string;
    recruiterUserId: string | null;
    tokenHash: string;
    tokenExpiresAt: Date;
    reminderScheduledFor: Date | null;
    idempotencyKey: string;
  }): Promise<{ record: InterviewConfirmationRecord; created: boolean }>;
  respondAtomically(params: {
    confirmationId: string;
    decision: "CONFIRMED" | "DECLINED";
    declineReason: string | null;
    respondedAt: Date;
  }): Promise<InterviewConfirmationRecord | null>;
  cancelPendingForInterview(params: {
    interviewId: string;
    newStatus: "CANCELLED" | "EXPIRED";
    now: Date;
  }): Promise<InterviewConfirmationRecord[]>;
  listDueReminders(now: Date): Promise<InterviewConfirmationRecord[]>;
  markReminderSent(confirmationId: string, sentAt: Date): Promise<void>;
  listTimedOutPending(now: Date): Promise<InterviewConfirmationRecord[]>;
  markNoResponse(confirmationId: string, now: Date): Promise<InterviewConfirmationRecord | null>;
}

function mapRow(row: typeof interviewConfirmations.$inferSelect): InterviewConfirmationRecord {
  return {
    ...row,
    confirmationStatus: row.confirmationStatus as ConfirmationStatus,
    responseSource: (row.responseSource as ResponseSource | null) ?? null,
  };
}

export function createDrizzleInterviewConfirmationsRepository(): InterviewConfirmationsRepository {
  return {
    async getOrganizationTimezone() {
      const db = getDb();
      const [row] = await db
        .select({ value: organizationSettings.value })
        .from(organizationSettings)
        .where(eq(organizationSettings.key, "org_timezone"))
        .limit(1);
      return typeof row?.value === "string" && row.value.trim() ? row.value.trim() : "Asia/Kolkata";
    },

    async getInterviewContext(interviewId) {
      const db = getDb();
      const [row] = await db
        .select({
          interviewId: interviews.id,
          submissionId: interviews.submissionId,
          jobId: submissions.jobId,
          accountId: jobs.accountId,
          candidateId: submissions.candidateId,
          candidateName: candidates.fullName,
          interviewType: interviews.interviewType,
          scheduledAt: interviews.scheduledAt,
          durationMinutes: interviews.durationMinutes,
          outcome: interviews.outcome,
          recruiterUserId: submissions.submittedBy,
        })
        .from(interviews)
        .innerJoin(submissions, eq(interviews.submissionId, submissions.id))
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .where(eq(interviews.id, interviewId))
        .limit(1);
      return row ?? null;
    },

    async listByInterview(interviewId) {
      const db = getDb();
      const rows = await db
        .select()
        .from(interviewConfirmations)
        .where(eq(interviewConfirmations.interviewId, interviewId))
        .orderBy(desc(interviewConfirmations.createdAt));
      return rows.map(mapRow);
    },

    async findByTokenHash(tokenHash) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(interviewConfirmations)
        .where(eq(interviewConfirmations.confirmationTokenHash, tokenHash))
        .limit(1);
      return row ? mapRow(row) : null;
    },

    async createPending(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        // Lock the parent interview row to prevent concurrent duplicate PENDING confirmations.
        const [iv] = await tx
          .select({ id: interviews.id })
          .from(interviews)
          .where(eq(interviews.id, params.interviewId))
          .for("update")
          .limit(1);
        if (!iv) throw new NotFoundError("Interview not found.");

        const [existingPending] = await tx
          .select()
          .from(interviewConfirmations)
          .where(
            and(
              eq(interviewConfirmations.interviewId, params.interviewId),
              eq(interviewConfirmations.confirmationStatus, "PENDING"),
            ),
          )
          .limit(1);
        if (existingPending) {
          return { record: mapRow(existingPending), created: false };
        }

        const [inserted] = await tx
          .insert(interviewConfirmations)
          .values({
            interviewId: params.interviewId,
            candidateId: params.candidateId,
            recruiterUserId: params.recruiterUserId,
            confirmationStatus: "PENDING",
            confirmationTokenHash: params.tokenHash,
            tokenExpiresAt: params.tokenExpiresAt,
            reminderScheduledFor: params.reminderScheduledFor,
            idempotencyKey: params.idempotencyKey,
          })
          .onConflictDoNothing({ target: interviewConfirmations.idempotencyKey })
          .returning();

        if (!inserted) {
          const [existing] = await tx
            .select()
            .from(interviewConfirmations)
            .where(eq(interviewConfirmations.idempotencyKey, params.idempotencyKey))
            .limit(1);
          if (!existing) throw new Error("Failed to resolve idempotent confirmation.");
          return { record: mapRow(existing), created: false };
        }
        return { record: mapRow(inserted), created: true };
      });
    },

    async respondAtomically({ confirmationId, decision, declineReason, respondedAt }) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [updated] = await tx
          .update(interviewConfirmations)
          .set({
            confirmationStatus: decision,
            respondedAt,
            responseSource: "LINK",
            declineReason: decision === "DECLINED" ? declineReason : null,
            // Invalidate single-use token immediately upon response.
            tokenExpiresAt: respondedAt,
            updatedAt: respondedAt,
          })
          .where(
            and(
              eq(interviewConfirmations.id, confirmationId),
              eq(interviewConfirmations.confirmationStatus, "PENDING"),
            ),
          )
          .returning();
        return updated ? mapRow(updated) : null;
      });
    },

    async cancelPendingForInterview({ interviewId, newStatus, now }) {
      const db = getDb();
      const updated = await db
        .update(interviewConfirmations)
        .set({
          confirmationStatus: newStatus,
          responseSource: "SYSTEM",
          tokenExpiresAt: now,
          updatedAt: now,
        })
        .where(
          and(
            eq(interviewConfirmations.interviewId, interviewId),
            eq(interviewConfirmations.confirmationStatus, "PENDING"),
          ),
        )
        .returning();
      return updated.map(mapRow);
    },

    async listDueReminders(now) {
      const db = getDb();
      const rows = await db
        .select()
        .from(interviewConfirmations)
        .where(
          and(
            eq(interviewConfirmations.confirmationStatus, "PENDING"),
            isNull(interviewConfirmations.reminderSentAt),
            lte(interviewConfirmations.reminderScheduledFor, now),
          ),
        )
        .limit(100);
      return rows.map(mapRow);
    },

    async markReminderSent(confirmationId, sentAt) {
      const db = getDb();
      await db
        .update(interviewConfirmations)
        .set({ reminderSentAt: sentAt, updatedAt: sentAt })
        .where(eq(interviewConfirmations.id, confirmationId));
    },

    async listTimedOutPending(now) {
      const db = getDb();
      const rows = await db
        .select()
        .from(interviewConfirmations)
        .where(
          and(
            eq(interviewConfirmations.confirmationStatus, "PENDING"),
            lte(interviewConfirmations.tokenExpiresAt, now),
          ),
        )
        .limit(100);
      return rows.map(mapRow);
    },

    async markNoResponse(confirmationId, now) {
      const db = getDb();
      const [updated] = await db
        .update(interviewConfirmations)
        .set({
          confirmationStatus: "NO_RESPONSE",
          responseSource: "SYSTEM",
          updatedAt: now,
        })
        .where(
          and(
            eq(interviewConfirmations.id, confirmationId),
            eq(interviewConfirmations.confirmationStatus, "PENDING"),
          ),
        )
        .returning();
      return updated ? mapRow(updated) : null;
    },
  };
}
