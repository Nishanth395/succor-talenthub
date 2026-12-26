import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  accounts,
  candidates,
  interviews,
  jobAssignments,
  jobs,
  pipelineEvents,
  resumeVersions,
  submissions,
  users,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import type {
  CreateInterviewInput,
  CreateSubmissionInput,
  InterviewOutcome,
  InterviewType,
  PipelineStageCode,
  TransitionStageInput,
  UpdateInterviewInput,
} from "@/modules/pipeline/schemas";
import { assertValidStageTransition, isTerminalStage } from "@/modules/pipeline/transitions";

export interface SubmissionSummary {
  id: string;
  jobId: string;
  jobCode: string | null;
  jobTitle: string | null;
  accountId: string;
  accountName: string | null;
  candidateId: string;
  candidateName: string | null;
  candidateEmail: string | null;
  resumeVersionId: string;
  resumeFilename: string | null;
  submittedBy: string;
  submittedByName: string | null;
  stageCode: PipelineStageCode;
  submissionNotes: string | null;
  clientFeedback: string | null;
  rejectionReason: string | null;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
  closedAt: Date | null;
}

export interface PipelineEventRecord {
  id: string;
  submissionId: string;
  fromStageCode: PipelineStageCode | null;
  toStageCode: PipelineStageCode;
  actorId: string | null;
  actorName: string | null;
  reason: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface InterviewRecord {
  id: string;
  submissionId: string;
  roundNumber: number;
  interviewType: InterviewType;
  scheduledAt: Date;
  durationMinutes: number;
  interviewerInfo: Array<Record<string, unknown>>;
  locationOrMeetingUrl: string | null;
  calendarEventRef: string | null;
  outcome: InterviewOutcome;
  feedback: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface JobAuthContext {
  jobId: string;
  accountId: string;
  status: string;
  assignedUserIds: string[];
}

export interface PipelineRepository {
  getJobAuthContext(jobId: string): Promise<JobAuthContext | null>;
  getSubmissionById(submissionId: string): Promise<SubmissionSummary | null>;
  listSubmissionsForJob(jobId: string): Promise<SubmissionSummary[]>;
  listSubmissionsForCandidate(candidateId: string): Promise<SubmissionSummary[]>;
  getSubmittedAccountIdsForCandidate(candidateId: string): Promise<string[]>;
  createSubmission(
    jobId: string,
    input: CreateSubmissionInput,
    actorId: string,
  ): Promise<SubmissionSummary>;
  transitionStage(
    submissionId: string,
    input: TransitionStageInput,
    actorId: string,
  ): Promise<{ submission: SubmissionSummary; fromStage: PipelineStageCode }>;
  listEvents(submissionId: string): Promise<PipelineEventRecord[]>;
  listInterviews(submissionId: string): Promise<InterviewRecord[]>;
  findInterviewById(interviewId: string): Promise<InterviewRecord | null>;
  createInterview(
    submissionId: string,
    input: CreateInterviewInput,
    actorId: string,
  ): Promise<InterviewRecord>;
  updateInterview(
    interviewId: string,
    input: UpdateInterviewInput,
    actorId: string,
  ): Promise<InterviewRecord>;
}

const SUBMISSION_SELECT = {
  id: submissions.id,
  jobId: submissions.jobId,
  jobCode: jobs.jobCode,
  jobTitle: jobs.title,
  accountId: jobs.accountId,
  accountName: accounts.name,
  candidateId: submissions.candidateId,
  candidateName: candidates.fullName,
  candidateEmail: candidates.primaryEmail,
  resumeVersionId: submissions.resumeVersionId,
  resumeFilename: resumeVersions.originalFilename,
  submittedBy: submissions.submittedBy,
  submittedByName: users.fullName,
  stageCode: submissions.stageCode,
  submissionNotes: submissions.submissionNotes,
  clientFeedback: submissions.clientFeedback,
  rejectionReason: submissions.rejectionReason,
  isActive: submissions.isActive,
  createdAt: submissions.createdAt,
  updatedAt: submissions.updatedAt,
  closedAt: submissions.closedAt,
};

export function createDrizzlePipelineRepository(): PipelineRepository {
  return {
    async getJobAuthContext(jobId) {
      const db = getDb();
      const [job] = await db
        .select({ id: jobs.id, accountId: jobs.accountId, status: jobs.status })
        .from(jobs)
        .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
        .limit(1);
      if (!job) return null;
      const assignments = await db
        .select({ userId: jobAssignments.userId })
        .from(jobAssignments)
        .where(and(eq(jobAssignments.jobId, jobId), isNull(jobAssignments.unassignedAt)));
      return {
        jobId: job.id,
        accountId: job.accountId,
        status: job.status,
        assignedUserIds: assignments.map((a) => a.userId),
      };
    },

    async getSubmissionById(submissionId) {
      const db = getDb();
      const [row] = await db
        .select(SUBMISSION_SELECT)
        .from(submissions)
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(jobs.accountId, accounts.id))
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .innerJoin(resumeVersions, eq(submissions.resumeVersionId, resumeVersions.id))
        .leftJoin(users, eq(submissions.submittedBy, users.id))
        .where(eq(submissions.id, submissionId))
        .limit(1);
      if (!row) return null;
      return { ...row, stageCode: row.stageCode as PipelineStageCode };
    },

    async listSubmissionsForJob(jobId) {
      const db = getDb();
      const rows = await db
        .select(SUBMISSION_SELECT)
        .from(submissions)
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(jobs.accountId, accounts.id))
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .innerJoin(resumeVersions, eq(submissions.resumeVersionId, resumeVersions.id))
        .leftJoin(users, eq(submissions.submittedBy, users.id))
        .where(eq(submissions.jobId, jobId))
        .orderBy(desc(submissions.updatedAt));
      return rows.map((r) => ({ ...r, stageCode: r.stageCode as PipelineStageCode }));
    },

    async listSubmissionsForCandidate(candidateId) {
      const db = getDb();
      const rows = await db
        .select(SUBMISSION_SELECT)
        .from(submissions)
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .innerJoin(accounts, eq(jobs.accountId, accounts.id))
        .innerJoin(candidates, eq(submissions.candidateId, candidates.id))
        .innerJoin(resumeVersions, eq(submissions.resumeVersionId, resumeVersions.id))
        .leftJoin(users, eq(submissions.submittedBy, users.id))
        .where(eq(submissions.candidateId, candidateId))
        .orderBy(desc(submissions.updatedAt));
      return rows.map((r) => ({ ...r, stageCode: r.stageCode as PipelineStageCode }));
    },

    async getSubmittedAccountIdsForCandidate(candidateId) {
      const db = getDb();
      const rows = await db
        .selectDistinct({ accountId: jobs.accountId })
        .from(submissions)
        .innerJoin(jobs, eq(submissions.jobId, jobs.id))
        .where(eq(submissions.candidateId, candidateId));
      return rows.map((r) => r.accountId);
    },

    async createSubmission(jobId, input, actorId) {
      const db = getDb();
      const submissionId = await db.transaction(async (tx) => {
        const [job] = await tx
          .select({ id: jobs.id, status: jobs.status })
          .from(jobs)
          .where(and(eq(jobs.id, jobId), isNull(jobs.deletedAt)))
          .for("update")
          .limit(1);
        if (!job) throw new NotFoundError("Job order not found.");
        if (job.status !== "OPEN") {
          throw new ConflictError("Candidates can only be submitted to OPEN jobs.");
        }

        const [candidate] = await tx
          .select({
            id: candidates.id,
            currentResumeVersionId: candidates.currentResumeVersionId,
            status: candidates.status,
          })
          .from(candidates)
          .where(and(eq(candidates.id, input.candidateId), isNull(candidates.deletedAt)))
          .for("update")
          .limit(1);
        if (!candidate) throw new NotFoundError("Candidate not found.");
        if (candidate.status === "DO_NOT_CONTACT") {
          throw new ConflictError("This candidate is marked DO_NOT_CONTACT.");
        }

        const resumeVersionId = input.resumeVersionId ?? candidate.currentResumeVersionId;
        if (!resumeVersionId) {
          throw new ValidationError(
            "Candidate has no verified resume version. Upload a resume before submitting.",
          );
        }

        const [resume] = await tx
          .select({
            id: resumeVersions.id,
            candidateId: resumeVersions.candidateId,
            parseStatus: resumeVersions.parseStatus,
          })
          .from(resumeVersions)
          .where(eq(resumeVersions.id, resumeVersionId))
          .limit(1);
        if (!resume || resume.candidateId !== input.candidateId) {
          throw new ValidationError("Resume version does not belong to this candidate.");
        }
        if (resume.parseStatus === "PENDING_UPLOAD") {
          throw new ConflictError("Selected resume upload has not completed yet.");
        }

        const [dupActive] = await tx
          .select({ id: submissions.id })
          .from(submissions)
          .where(
            and(
              eq(submissions.jobId, jobId),
              eq(submissions.candidateId, input.candidateId),
              eq(submissions.isActive, true),
            ),
          )
          .limit(1);
        if (dupActive) {
          throw new ConflictError(
            "An active submission already exists for this candidate and job.",
          );
        }

        const [inserted] = await tx
          .insert(submissions)
          .values({
            jobId,
            candidateId: input.candidateId,
            resumeVersionId,
            submittedBy: actorId,
            stageCode: input.initialStage,
            submissionNotes: input.submissionNotes ?? null,
            isActive: true,
          })
          .returning({ id: submissions.id });
        if (!inserted) throw new Error("Failed to create submission.");

        await tx.insert(pipelineEvents).values({
          submissionId: inserted.id,
          fromStageCode: null,
          toStageCode: input.initialStage,
          actorId,
          reason: input.submissionNotes ?? "Initial submission",
          metadata: { resumeVersionId },
        });
        return inserted.id;
      });

      const created = await this.getSubmissionById(submissionId);
      if (!created) throw new Error("Failed to load created submission.");
      return created;
    },

    async transitionStage(submissionId, input, actorId) {
      const db = getDb();
      const fromStage = await db.transaction(async (tx) => {
        const [current] = await tx
          .select({
            id: submissions.id,
            stageCode: submissions.stageCode,
            isActive: submissions.isActive,
          })
          .from(submissions)
          .where(eq(submissions.id, submissionId))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Submission not found.");

        const prev = current.stageCode as PipelineStageCode;
        assertValidStageTransition(prev, input.toStage);

        const terminal = isTerminalStage(input.toStage);
        await tx
          .update(submissions)
          .set({
            stageCode: input.toStage,
            isActive: !terminal,
            closedAt: terminal ? new Date() : null,
            ...(input.clientFeedback !== undefined ? { clientFeedback: input.clientFeedback } : {}),
            ...(input.rejectionReason !== undefined
              ? { rejectionReason: input.rejectionReason }
              : {}),
            updatedAt: new Date(),
          })
          .where(eq(submissions.id, submissionId));

        await tx.insert(pipelineEvents).values({
          submissionId,
          fromStageCode: prev,
          toStageCode: input.toStage,
          actorId,
          reason: input.reason ?? input.rejectionReason ?? null,
          metadata: {
            ...(input.clientFeedback ? { hasClientFeedback: true } : {}),
            terminal,
          },
        });
        return prev;
      });

      const updated = await this.getSubmissionById(submissionId);
      if (!updated) throw new NotFoundError("Submission not found.");
      return { submission: updated, fromStage };
    },

    async listEvents(submissionId) {
      const db = getDb();
      const rows = await db
        .select({
          id: pipelineEvents.id,
          submissionId: pipelineEvents.submissionId,
          fromStageCode: pipelineEvents.fromStageCode,
          toStageCode: pipelineEvents.toStageCode,
          actorId: pipelineEvents.actorId,
          actorName: users.fullName,
          reason: pipelineEvents.reason,
          metadata: pipelineEvents.metadata,
          createdAt: pipelineEvents.createdAt,
        })
        .from(pipelineEvents)
        .leftJoin(users, eq(pipelineEvents.actorId, users.id))
        .where(eq(pipelineEvents.submissionId, submissionId))
        .orderBy(desc(pipelineEvents.createdAt));
      return rows.map((r) => ({
        ...r,
        fromStageCode: r.fromStageCode as PipelineStageCode | null,
        toStageCode: r.toStageCode as PipelineStageCode,
      }));
    },

    async listInterviews(submissionId) {
      const db = getDb();
      const rows = await db
        .select({
          id: interviews.id,
          submissionId: interviews.submissionId,
          roundNumber: interviews.roundNumber,
          interviewType: interviews.interviewType,
          scheduledAt: interviews.scheduledAt,
          durationMinutes: interviews.durationMinutes,
          interviewerInfo: interviews.interviewerInfo,
          locationOrMeetingUrl: interviews.locationOrMeetingUrl,
          calendarEventRef: interviews.calendarEventRef,
          outcome: interviews.outcome,
          feedback: interviews.feedback,
          createdAt: interviews.createdAt,
          updatedAt: interviews.updatedAt,
        })
        .from(interviews)
        .where(eq(interviews.submissionId, submissionId))
        .orderBy(interviews.roundNumber);
      return rows.map((r) => ({
        ...r,
        interviewType: r.interviewType as InterviewType,
        outcome: r.outcome as InterviewOutcome,
      }));
    },

    async findInterviewById(interviewId) {
      const db = getDb();
      const [row] = await db
        .select({
          id: interviews.id,
          submissionId: interviews.submissionId,
          roundNumber: interviews.roundNumber,
          interviewType: interviews.interviewType,
          scheduledAt: interviews.scheduledAt,
          durationMinutes: interviews.durationMinutes,
          interviewerInfo: interviews.interviewerInfo,
          locationOrMeetingUrl: interviews.locationOrMeetingUrl,
          calendarEventRef: interviews.calendarEventRef,
          outcome: interviews.outcome,
          feedback: interviews.feedback,
          createdAt: interviews.createdAt,
          updatedAt: interviews.updatedAt,
        })
        .from(interviews)
        .where(eq(interviews.id, interviewId))
        .limit(1);
      if (!row) return null;
      return {
        ...row,
        interviewType: row.interviewType as InterviewType,
        outcome: row.outcome as InterviewOutcome,
      };
    },

    async createInterview(submissionId, input, actorId) {
      const db = getDb();
      const inserted = await db.transaction(async (tx) => {
        const [sub] = await tx
          .select({ id: submissions.id })
          .from(submissions)
          .where(eq(submissions.id, submissionId))
          .for("update")
          .limit(1);
        if (!sub) throw new NotFoundError("Submission not found.");

        const [maxRow] = await tx
          .select({
            maxRound: sql<number>`coalesce(max(${interviews.roundNumber}), 0)::int`,
          })
          .from(interviews)
          .where(eq(interviews.submissionId, submissionId));
        const roundNumber = (maxRow?.maxRound ?? 0) + 1;

        const [row] = await tx
          .insert(interviews)
          .values({
            submissionId,
            roundNumber,
            interviewType: input.interviewType,
            scheduledAt: new Date(input.scheduledAt),
            durationMinutes: input.durationMinutes,
            interviewerInfo: input.interviewerInfo,
            locationOrMeetingUrl: input.locationOrMeetingUrl ?? null,
            outcome: "PENDING",
            createdBy: actorId,
            updatedBy: actorId,
          })
          .returning({
            id: interviews.id,
            submissionId: interviews.submissionId,
            roundNumber: interviews.roundNumber,
            interviewType: interviews.interviewType,
            scheduledAt: interviews.scheduledAt,
            durationMinutes: interviews.durationMinutes,
            interviewerInfo: interviews.interviewerInfo,
            locationOrMeetingUrl: interviews.locationOrMeetingUrl,
            calendarEventRef: interviews.calendarEventRef,
            outcome: interviews.outcome,
            feedback: interviews.feedback,
            createdAt: interviews.createdAt,
            updatedAt: interviews.updatedAt,
          });
        if (!row) throw new Error("Failed to schedule interview.");
        return row;
      });

      return {
        ...inserted,
        interviewType: inserted.interviewType as InterviewType,
        outcome: inserted.outcome as InterviewOutcome,
      };
    },

    async updateInterview(interviewId, input, actorId) {
      const db = getDb();
      const [row] = await db
        .update(interviews)
        .set({
          ...(input.scheduledAt !== undefined ? { scheduledAt: new Date(input.scheduledAt) } : {}),
          ...(input.durationMinutes !== undefined
            ? { durationMinutes: input.durationMinutes }
            : {}),
          ...(input.locationOrMeetingUrl !== undefined
            ? { locationOrMeetingUrl: input.locationOrMeetingUrl }
            : {}),
          ...(input.outcome !== undefined ? { outcome: input.outcome } : {}),
          ...(input.feedback !== undefined ? { feedback: input.feedback } : {}),
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(interviews.id, interviewId))
        .returning({
          id: interviews.id,
          submissionId: interviews.submissionId,
          roundNumber: interviews.roundNumber,
          interviewType: interviews.interviewType,
          scheduledAt: interviews.scheduledAt,
          durationMinutes: interviews.durationMinutes,
          interviewerInfo: interviews.interviewerInfo,
          locationOrMeetingUrl: interviews.locationOrMeetingUrl,
          calendarEventRef: interviews.calendarEventRef,
          outcome: interviews.outcome,
          feedback: interviews.feedback,
          createdAt: interviews.createdAt,
          updatedAt: interviews.updatedAt,
        });
      if (!row) throw new NotFoundError("Interview not found.");
      return {
        ...row,
        interviewType: row.interviewType as InterviewType,
        outcome: row.outcome as InterviewOutcome,
      };
    },
  };
}
