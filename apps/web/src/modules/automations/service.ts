import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { AppError, NotFoundError } from "@/lib/errors";
import { type AutomationHandlerRegistry, AutomationJobError } from "@/modules/automations/handlers";
import type {
  AutomationDeadLetterRecord,
  AutomationRunRecord,
  AutomationScheduleRecord,
  AutomationsRepository,
} from "@/modules/automations/repository";
import {
  computeBackoffDelayMs,
  DEFAULT_RETRY_POLICY,
  type RetryPolicy,
  sanitizeAutomationPayload,
  shouldRetryFailure,
} from "@/modules/automations/retry";
import type {
  AutomationExecutionMode,
  CreateAutomationScheduleInput,
  UpdateAutomationScheduleInput,
} from "@/modules/automations/schemas";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";
import { createNotificationsService } from "@/modules/notifications/service";

export interface AutomationsServiceDeps {
  repository: AutomationsRepository;
  registry: AutomationHandlerRegistry;
  auditWriter: AuditLogWriter;
  executionMode: AutomationExecutionMode;
  retryPolicy?: RetryPolicy;
  notificationsDeps?: NotificationsServiceDeps;
}

/**
 * Shared Automation Infrastructure Service.
 *
 * - Admin operations strictly enforce `admin:system` (`SUPER_ADMIN` only).
 * - Fails closed when `executionMode !== "DRY_RUN"` until production handlers are explicitly enabled.
 * - Uses PostgreSQL row-level locking + UNIQUE `idempotency_key` to prevent duplicate concurrent runs.
 * - Reuses Phase D1 `createNotificationsService` strictly for optional in-app status notices (zero emails).
 */
export function createAutomationsService(deps: AutomationsServiceDeps) {
  const retryPolicy = deps.retryPolicy ?? DEFAULT_RETRY_POLICY;

  function assertProductionGate(): void {
    if (deps.executionMode !== "DRY_RUN") {
      throw new AppError(
        "AUTOMATION_MODE_NOT_ENABLED",
        `Automation execution mode "${deps.executionMode}" is disabled. Keep AUTOMATION_EXECUTION_MODE=DRY_RUN until production execution is explicitly approved.`,
        503,
      );
    }
  }

  async function notifyAdminInApp(params: {
    recipientUserId: string | null;
    title: string;
    body: string;
    idempotencyKey: string;
    severity: "INFO" | "WARNING" | "URGENT";
    requestId: string;
  }): Promise<void> {
    if (!params.recipientUserId || !deps.notificationsDeps) return;
    try {
      const notifService = createNotificationsService(deps.notificationsDeps);
      await notifService.createNotification(
        {
          recipientUserId: params.recipientUserId,
          category: "SYSTEM",
          severity: params.severity,
          title: params.title,
          body: params.body,
          entityType: "automation_run",
          actionUrl: "/admin/automations",
          idempotencyKey: params.idempotencyKey,
          sendEmail: false, // Never send emails from automation engine in Phase D2.
        },
        { requestId: params.requestId },
      );
    } catch {
      // Never break automation state persistence if optional in-app notice fails.
    }
  }

  return {
    listRegisteredHandlers() {
      return deps.registry.list();
    },

    async listSchedules(actor: AuthenticatedActor): Promise<AutomationScheduleRecord[]> {
      assertAuthorized(actor, "admin:system");
      return deps.repository.listSchedules();
    },

    async createSchedule(
      actor: AuthenticatedActor,
      input: CreateAutomationScheduleInput,
      requestId: string,
    ): Promise<AutomationScheduleRecord> {
      assertAuthorized(actor, "admin:system");
      const created = await deps.repository.createSchedule(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "AUTOMATION_SCHEDULE_CREATED",
        entityType: "automation_schedule",
        entityId: created.id,
        requestId,
        changes: { jobKey: created.jobKey, enabled: created.enabled, timezone: created.timezone },
      });
      return created;
    },

    async updateSchedule(
      actor: AuthenticatedActor,
      scheduleId: string,
      input: UpdateAutomationScheduleInput,
      requestId: string,
    ): Promise<AutomationScheduleRecord> {
      assertAuthorized(actor, "admin:system");
      const updated = await deps.repository.updateSchedule(scheduleId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "AUTOMATION_SCHEDULE_UPDATED",
        entityType: "automation_schedule",
        entityId: updated.id,
        requestId,
        changes: { updatedFields: Object.keys(input), enabled: updated.enabled },
      });
      return updated;
    },

    async listRuns(actor: AuthenticatedActor, limit = 50): Promise<AutomationRunRecord[]> {
      assertAuthorized(actor, "admin:system");
      return deps.repository.listRuns(limit);
    },

    async listDeadLetters(
      actor: AuthenticatedActor,
      onlyUnresolved = false,
    ): Promise<AutomationDeadLetterRecord[]> {
      assertAuthorized(actor, "admin:system");
      return deps.repository.listDeadLetters(onlyUnresolved);
    },

    async resolveDeadLetter(
      actor: AuthenticatedActor,
      deadLetterId: string,
      requestId: string,
    ): Promise<AutomationDeadLetterRecord> {
      assertAuthorized(actor, "admin:system");
      const resolved = await deps.repository.resolveDeadLetter(deadLetterId, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "AUTOMATION_DEAD_LETTER_RESOLVED",
        entityType: "automation_dead_letter",
        entityId: resolved.id,
        requestId,
        changes: { jobKey: resolved.jobKey },
      });
      return resolved;
    },

    async cancelRun(
      actor: AuthenticatedActor,
      runId: string,
      requestId: string,
    ): Promise<AutomationRunRecord> {
      assertAuthorized(actor, "admin:system");
      const cancelled = await deps.repository.transitionRun({
        runId,
        toStatus: "CANCELLED",
        completedAt: new Date(),
      });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "AUTOMATION_RUN_CANCELLED",
        entityType: "automation_run",
        entityId: cancelled.id,
        requestId,
        changes: { jobKey: cancelled.jobKey },
      });
      return cancelled;
    },

    /**
     * Executes a registered automation handler under strict idempotency, retry policy,
     * exponential backoff calculation, and dead-letter persistence.
     */
    async executeJob(params: {
      jobKey: string;
      idempotencyKey: string;
      executionType: "DRY_RUN" | "MANUAL" | "SCHEDULED" | "RETRY";
      payload: Record<string, unknown>;
      triggeredBy: string | null;
      triggeredByRole?: "RECRUITER" | "MANAGER" | "HR" | "ACCOUNT_TEAM" | "SUPER_ADMIN" | null;
      maxAttempts?: number;
      requestId: string;
    }): Promise<{
      run: AutomationRunRecord;
      deduplicated: boolean;
      retryDelayMs: number | null;
      deadLettered: boolean;
    }> {
      assertProductionGate();

      const handler = deps.registry.get(params.jobKey);
      if (!handler) {
        throw new NotFoundError(`No registered automation handler for "${params.jobKey}".`);
      }

      const safePayload = sanitizeAutomationPayload(params.payload);
      const schedule = await deps.repository.findScheduleByJobKey(params.jobKey);
      const maxAttempts = Math.min(Math.max(params.maxAttempts ?? retryPolicy.maxAttempts, 1), 10);

      const { run: initialRun, created } = await deps.repository.createOrGetRun({
        scheduleId: schedule?.id ?? null,
        jobKey: params.jobKey,
        executionType: params.executionType,
        idempotencyKey: params.idempotencyKey,
        triggeredBy: params.triggeredBy,
        inputSummary: safePayload,
      });

      if (!created) {
        return {
          run: initialRun,
          deduplicated: true,
          retryDelayMs: null,
          deadLettered: initialRun.status === "DEAD_LETTERED",
        };
      }

      let currentRun = initialRun;
      let lastDelayMs: number | null = null;
      let deadLettered = false;

      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        const startedAt = new Date();
        currentRun = await deps.repository.transitionRun({
          runId: currentRun.id,
          toStatus: "RUNNING",
          attemptNumber: attempt,
          startedAt,
        });

        try {
          const outcome = await handler.execute({
            runId: currentRun.id,
            jobKey: params.jobKey,
            mode: deps.executionMode,
            attemptNumber: attempt,
            payload: safePayload,
          });
          const completedAt = new Date();
          currentRun = await deps.repository.transitionRun({
            runId: currentRun.id,
            toStatus: "SUCCEEDED",
            completedAt,
            durationMs: Math.max(0, completedAt.getTime() - startedAt.getTime()),
            resultSummary: sanitizeAutomationPayload(outcome.summary),
            errorCode: null,
            errorMessage: null,
          });
          if (schedule) {
            await deps.repository.touchScheduleLastRun(schedule.id, completedAt);
          }
          break;
        } catch (err) {
          const isJobErr = err instanceof AutomationJobError;
          const retryable = isJobErr ? err.retryable : false;
          const errorCode = isJobErr ? err.code : "UNHANDLED_AUTOMATION_ERROR";
          const errorMessage = (
            err instanceof Error ? err.message : "Automation execution failed."
          ).slice(0, 400);
          const completedAt = new Date();
          const durationMs = Math.max(0, completedAt.getTime() - startedAt.getTime());

          if (shouldRetryFailure({ retryable, attemptNumber: attempt, maxAttempts })) {
            lastDelayMs = computeBackoffDelayMs(attempt, { ...retryPolicy, maxAttempts });
            currentRun = await deps.repository.transitionRun({
              runId: currentRun.id,
              toStatus: "RETRYING",
              durationMs,
              errorCode,
              errorMessage,
              resultSummary: { lastRetryDelayMs: lastDelayMs, attempt },
            });
            continue;
          }

          currentRun = await deps.repository.transitionRun({
            runId: currentRun.id,
            toStatus: "DEAD_LETTERED",
            completedAt,
            durationMs,
            errorCode,
            errorMessage,
          });
          await deps.repository.createDeadLetter({
            automationRunId: currentRun.id,
            jobKey: params.jobKey,
            failureReason: `${errorCode}: ${errorMessage}`,
            failureDetails: { retryable, finalAttempt: attempt, maxAttempts },
            originalPayload: safePayload,
            retryCount: attempt - 1,
          });
          deadLettered = true;
          await notifyAdminInApp({
            recipientUserId: params.triggeredBy,
            title: `Automation dead-lettered: ${params.jobKey}`,
            body: `Execution ended in DEAD_LETTERED (${errorCode}) after ${attempt} attempt(s).`,
            idempotencyKey: `automation:dlq:${currentRun.id}`,
            severity: "WARNING",
            requestId: params.requestId,
          });
          break;
        }
      }

      await deps.auditWriter.write({
        actorId: params.triggeredBy,
        actorRole: params.triggeredByRole ?? null,
        action: deadLettered ? "AUTOMATION_RUN_DEAD_LETTERED" : "AUTOMATION_RUN_TRIGGERED",
        entityType: "automation_run",
        entityId: currentRun.id,
        requestId: params.requestId,
        changes: {
          jobKey: params.jobKey,
          status: currentRun.status,
          attemptNumber: currentRun.attemptNumber,
          mode: deps.executionMode,
        },
      });

      return { run: currentRun, deduplicated: false, retryDelayMs: lastDelayMs, deadLettered };
    },
  };
}
