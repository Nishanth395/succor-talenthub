import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { NotFoundError } from "@/lib/errors";
import type {
  InterviewRecord,
  PipelineEventRecord,
  PipelineRepository,
  SubmissionSummary,
} from "@/modules/pipeline/repository";
import type {
  CreateInterviewInput,
  CreateSubmissionInput,
  PipelineStageCode,
  TransitionStageInput,
  UpdateInterviewInput,
} from "@/modules/pipeline/schemas";

export interface PipelineServiceDeps {
  repository: PipelineRepository;
  auditWriter: AuditLogWriter;
}

export function createPipelineService(deps: PipelineServiceDeps) {
  return {
    async listSubmissionsForJob(
      actor: AuthenticatedActor,
      jobId: string,
    ): Promise<SubmissionSummary[]> {
      const ctx = await deps.repository.getJobAuthContext(jobId);
      if (!ctx) throw new NotFoundError("Job order not found.");
      assertAuthorized(actor, "pipeline:read", {
        accountId: ctx.accountId,
        assignedUserIds: ctx.assignedUserIds,
      });
      return deps.repository.listSubmissionsForJob(jobId);
    },

    async listSubmissionsForCandidate(
      actor: AuthenticatedActor,
      candidateId: string,
    ): Promise<SubmissionSummary[]> {
      const submittedToAccountIds =
        await deps.repository.getSubmittedAccountIdsForCandidate(candidateId);
      assertAuthorized(actor, "candidates:read", { submittedToAccountIds });

      const all = await deps.repository.listSubmissionsForCandidate(candidateId);
      const isAccountOnly =
        actor.roles.includes("ACCOUNT_TEAM") &&
        !actor.roles.includes("SUPER_ADMIN") &&
        !actor.roles.includes("MANAGER") &&
        !actor.roles.includes("RECRUITER");
      return isAccountOnly ? all.filter((s) => actor.managedAccountIds.includes(s.accountId)) : all;
    },

    async submitCandidate(
      actor: AuthenticatedActor,
      jobId: string,
      input: CreateSubmissionInput,
      requestId: string,
    ): Promise<SubmissionSummary> {
      const ctx = await deps.repository.getJobAuthContext(jobId);
      if (!ctx) throw new NotFoundError("Job order not found.");
      assertAuthorized(actor, "pipeline:write", {
        accountId: ctx.accountId,
        assignedUserIds: ctx.assignedUserIds,
      });

      const created = await deps.repository.createSubmission(jobId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "SUBMISSION_CREATED",
        entityType: "submission",
        entityId: created.id,
        requestId,
        changes: {
          jobId,
          candidateId: created.candidateId,
          resumeVersionId: created.resumeVersionId,
          stageCode: created.stageCode,
        },
      });
      return created;
    },

    async getSubmissionDetail(
      actor: AuthenticatedActor,
      submissionId: string,
    ): Promise<{ submission: SubmissionSummary; events: PipelineEventRecord[] }> {
      const submission = await deps.repository.getSubmissionById(submissionId);
      if (!submission) throw new NotFoundError("Submission not found.");
      assertAuthorized(actor, "pipeline:read", { accountId: submission.accountId });
      const events = await deps.repository.listEvents(submissionId);
      return { submission, events };
    },

    async transitionStage(
      actor: AuthenticatedActor,
      submissionId: string,
      input: TransitionStageInput,
      requestId: string,
    ): Promise<{ submission: SubmissionSummary; fromStage: PipelineStageCode }> {
      const existing = await deps.repository.getSubmissionById(submissionId);
      if (!existing) throw new NotFoundError("Submission not found.");
      const ctx = await deps.repository.getJobAuthContext(existing.jobId);
      if (!ctx) throw new NotFoundError("Job order not found.");

      assertAuthorized(actor, "pipeline:write", {
        accountId: ctx.accountId,
        assignedUserIds: ctx.assignedUserIds,
      });

      const result = await deps.repository.transitionStage(submissionId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "SUBMISSION_STAGE_CHANGED",
        entityType: "submission",
        entityId: submissionId,
        requestId,
        changes: {
          jobId: existing.jobId,
          candidateId: existing.candidateId,
          fromStage: result.fromStage,
          toStage: result.submission.stageCode,
          reason: input.reason ?? input.rejectionReason ?? null,
        },
      });
      return result;
    },

    async listInterviews(
      actor: AuthenticatedActor,
      submissionId: string,
    ): Promise<InterviewRecord[]> {
      const sub = await deps.repository.getSubmissionById(submissionId);
      if (!sub) throw new NotFoundError("Submission not found.");
      assertAuthorized(actor, "interviews:read", { accountId: sub.accountId });
      return deps.repository.listInterviews(submissionId);
    },

    async scheduleInterview(
      actor: AuthenticatedActor,
      submissionId: string,
      input: CreateInterviewInput,
      requestId: string,
    ): Promise<InterviewRecord> {
      const sub = await deps.repository.getSubmissionById(submissionId);
      if (!sub) throw new NotFoundError("Submission not found.");
      const ctx = await deps.repository.getJobAuthContext(sub.jobId);
      if (!ctx) throw new NotFoundError("Job order not found.");

      assertAuthorized(actor, "interviews:write", {
        accountId: ctx.accountId,
        assignedUserIds: ctx.assignedUserIds,
      });

      const created = await deps.repository.createInterview(submissionId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "INTERVIEW_SCHEDULED",
        entityType: "interview",
        entityId: created.id,
        requestId,
        changes: {
          submissionId,
          roundNumber: created.roundNumber,
          interviewType: created.interviewType,
        },
      });
      return created;
    },

    async updateInterview(
      actor: AuthenticatedActor,
      interviewId: string,
      input: UpdateInterviewInput,
      requestId: string,
    ): Promise<InterviewRecord> {
      const existing = await deps.repository.findInterviewById(interviewId);
      if (!existing) throw new NotFoundError("Interview not found.");
      const sub = await deps.repository.getSubmissionById(existing.submissionId);
      if (!sub) throw new NotFoundError("Submission not found.");
      const ctx = await deps.repository.getJobAuthContext(sub.jobId);
      if (!ctx) throw new NotFoundError("Job order not found.");

      assertAuthorized(actor, "interviews:write", {
        accountId: ctx.accountId,
        assignedUserIds: ctx.assignedUserIds,
      });

      const updated = await deps.repository.updateInterview(interviewId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "INTERVIEW_UPDATED",
        entityType: "interview",
        entityId: interviewId,
        requestId,
        changes: { submissionId: existing.submissionId, updatedFields: Object.keys(input) },
      });
      return updated;
    },
  };
}
