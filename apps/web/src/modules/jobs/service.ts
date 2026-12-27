import "server-only";

import { assertAuthorized, authorize } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { NotFoundError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import type { JobAssignmentRecord, JobsRepository, JobSummary } from "@/modules/jobs/repository";
import type {
  AssignRecruiterInput,
  CreateJobInput,
  ListJobsQuery,
  UpdateJobInput,
} from "@/modules/jobs/schemas";

export interface RequirementLifecycleEvent {
  jobId: string;
  actorId: string;
  requestId: string;
}

export interface JobsServiceDeps {
  repository: JobsRepository;
  auditWriter: AuditLogWriter;
  onRequirementActivatedOrUpdated?: (event: RequirementLifecycleEvent) => Promise<void>;
}

function redactJobRates(actor: AuthenticatedActor, job: JobSummary): JobSummary {
  if (authorize(actor, "commercial:read", { accountId: job.accountId })) {
    return job;
  }
  return {
    ...job,
    billRateMin: null,
    billRateMax: null,
    rateCurrency: null,
  };
}

function isAccountScopedOnly(actor: AuthenticatedActor): boolean {
  return (
    actor.roles.includes("ACCOUNT_TEAM") &&
    !actor.roles.includes("SUPER_ADMIN") &&
    !actor.roles.includes("MANAGER") &&
    !actor.roles.includes("RECRUITER")
  );
}

export function createJobsService(deps: JobsServiceDeps) {
  async function notifyRequirementLifecycle(event: RequirementLifecycleEvent): Promise<void> {
    if (!deps.onRequirementActivatedOrUpdated) return;
    try {
      await deps.onRequirementActivatedOrUpdated(event);
    } catch (err) {
      // Preserve the successful job save; D2 scheduled sweeps will retry missed/failed work.
      logServerError("Job requirement alert evaluation failed", event.requestId, err);
    }
  }

  return {
    async listJobs(
      actor: AuthenticatedActor,
      query: ListJobsQuery,
    ): Promise<{ items: JobSummary[]; nextCursor: string | null }> {
      if (isAccountScopedOnly(actor)) {
        const result = await deps.repository.list(query, {
          allowedAccountIds: actor.managedAccountIds,
        });
        return {
          items: result.items.map((j) => redactJobRates(actor, j)),
          nextCursor: result.nextCursor,
        };
      }

      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("MANAGER")) {
        assertAuthorized(actor, "jobs:read_all");
        const result = await deps.repository.list(query);
        return {
          items: result.items.map((j) => redactJobRates(actor, j)),
          nextCursor: result.nextCursor,
        };
      }

      // Recruiters view all active (OPEN) jobs.
      assertAuthorized(actor, "jobs:read_active");
      const result = await deps.repository.list(query, { activeOnly: true });
      return {
        items: result.items.map((j) => redactJobRates(actor, j)),
        nextCursor: result.nextCursor,
      };
    },

    async getJob(actor: AuthenticatedActor, jobId: string): Promise<JobSummary> {
      const job = await deps.repository.findById(jobId);
      if (!job) throw new NotFoundError("Job order not found.");

      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("MANAGER")) {
        assertAuthorized(actor, "jobs:read_all");
      } else if (actor.roles.includes("RECRUITER")) {
        const assignedUserIds = await deps.repository.getActiveAssignedUserIds(jobId);
        if (job.status !== "OPEN") {
          assertAuthorized(actor, "jobs:manage", { assignedUserIds });
        } else {
          assertAuthorized(actor, "jobs:read_active");
        }
      } else {
        assertAuthorized(actor, "jobs:read_active", { accountId: job.accountId });
      }
      return redactJobRates(actor, job);
    },

    async createJob(
      actor: AuthenticatedActor,
      input: CreateJobInput,
      requestId: string,
    ): Promise<JobSummary> {
      // Managers & Super Admin can create jobs; Account Team only for managed accounts.
      assertAuthorized(actor, "jobs:manage", { accountId: input.accountId });

      // Strip commercial rate fields if caller lacks commercial:write for this account.
      const canWriteRates = authorize(actor, "commercial:write", { accountId: input.accountId });
      const sanitizedInput: CreateJobInput = canWriteRates
        ? input
        : { ...input, billRateMin: null, billRateMax: null, rateCurrency: null };

      const created = await deps.repository.create(sanitizedInput, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "JOB_CREATED",
        entityType: "job",
        entityId: created.id,
        requestId,
        changes: {
          jobCode: created.jobCode,
          accountId: created.accountId,
          title: created.title,
          status: created.status,
        },
      });
      if (created.status === "OPEN") {
        await notifyRequirementLifecycle({
          jobId: created.id,
          actorId: actor.userId,
          requestId,
        });
      }
      return redactJobRates(actor, created);
    },

    async updateJob(
      actor: AuthenticatedActor,
      jobId: string,
      input: UpdateJobInput,
      requestId: string,
    ): Promise<JobSummary> {
      const existing = await deps.repository.findById(jobId);
      if (!existing) throw new NotFoundError("Job order not found.");

      const assignedUserIds = await deps.repository.getActiveAssignedUserIds(jobId);
      assertAuthorized(actor, "jobs:manage", {
        accountId: existing.accountId,
        assignedUserIds,
      });

      const canWriteRates = authorize(actor, "commercial:write", { accountId: existing.accountId });
      const sanitizedInput: UpdateJobInput = canWriteRates
        ? input
        : {
            ...input,
            billRateMin: undefined,
            billRateMax: undefined,
            rateCurrency: undefined,
          };

      const updated = await deps.repository.update(jobId, sanitizedInput, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "JOB_UPDATED",
        entityType: "job",
        entityId: jobId,
        requestId,
        changes: { updatedFields: Object.keys(sanitizedInput) },
      });
      if (updated.status === "OPEN") {
        await notifyRequirementLifecycle({
          jobId: jobId,
          actorId: actor.userId,
          requestId,
        });
      }
      return redactJobRates(actor, updated);
    },

    async listAssignments(
      actor: AuthenticatedActor,
      jobId: string,
    ): Promise<JobAssignmentRecord[]> {
      const existing = await deps.repository.findById(jobId);
      if (!existing) throw new NotFoundError("Job order not found.");

      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("MANAGER")) {
        assertAuthorized(actor, "jobs:read_all");
      } else {
        assertAuthorized(actor, "jobs:read_active", { accountId: existing.accountId });
      }
      return deps.repository.listAssignments(jobId);
    },

    async assignRecruiter(
      actor: AuthenticatedActor,
      jobId: string,
      input: AssignRecruiterInput,
      requestId: string,
    ): Promise<JobAssignmentRecord> {
      assertAuthorized(actor, "jobs:assign");
      const { record, replacedUserIds } = await deps.repository.assignRecruiter(
        jobId,
        input,
        actor.userId,
      );
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: replacedUserIds.length > 0 ? "JOB_REASSIGNED" : "JOB_ASSIGNED",
        entityType: "job_assignment",
        entityId: record.id,
        requestId,
        changes: {
          jobId,
          userId: input.userId,
          assignmentRole: input.assignmentRole,
          replacedUserIds,
          reason: input.reason ?? null,
        },
      });
      return record;
    },
  };
}
