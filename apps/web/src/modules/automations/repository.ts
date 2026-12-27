import "server-only";

import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { automationDeadLetters, automationRuns, automationSchedules } from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import { assertValidAutomationTransition } from "@/modules/automations/retry";
import type {
  AutomationExecutionType,
  AutomationScheduleType,
  AutomationStatus,
  CreateAutomationScheduleInput,
  UpdateAutomationScheduleInput,
} from "@/modules/automations/schemas";

export interface AutomationScheduleRecord {
  id: string;
  jobKey: string;
  name: string;
  description: string | null;
  enabled: boolean;
  scheduleType: AutomationScheduleType;
  cronExpression: string | null;
  timezone: string;
  configuration: Record<string, unknown>;
  nextRunAt: Date | null;
  lastRunAt: Date | null;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AutomationRunRecord {
  id: string;
  scheduleId: string | null;
  jobKey: string;
  executionType: AutomationExecutionType;
  status: AutomationStatus;
  idempotencyKey: string;
  startedAt: Date | null;
  completedAt: Date | null;
  durationMs: number | null;
  attemptNumber: number;
  triggeredBy: string | null;
  inputSummary: Record<string, unknown>;
  resultSummary: Record<string, unknown>;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: Date;
}

export interface AutomationDeadLetterRecord {
  id: string;
  automationRunId: string;
  jobKey: string;
  failureReason: string;
  failureDetails: Record<string, unknown>;
  originalPayload: Record<string, unknown>;
  retryCount: number;
  resolvedAt: Date | null;
  resolvedBy: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface AutomationsRepository {
  listSchedules(): Promise<AutomationScheduleRecord[]>;
  findScheduleByJobKey(jobKey: string): Promise<AutomationScheduleRecord | null>;
  createSchedule(
    input: CreateAutomationScheduleInput,
    actorId: string,
  ): Promise<AutomationScheduleRecord>;
  updateSchedule(
    scheduleId: string,
    input: UpdateAutomationScheduleInput,
    actorId: string,
  ): Promise<AutomationScheduleRecord>;
  touchScheduleLastRun(scheduleId: string, lastRunAt: Date): Promise<void>;

  createOrGetRun(params: {
    scheduleId: string | null;
    jobKey: string;
    executionType: AutomationExecutionType;
    idempotencyKey: string;
    triggeredBy: string | null;
    inputSummary: Record<string, unknown>;
  }): Promise<{ run: AutomationRunRecord; created: boolean }>;
  transitionRun(params: {
    runId: string;
    toStatus: AutomationStatus;
    attemptNumber?: number;
    startedAt?: Date | null;
    completedAt?: Date | null;
    durationMs?: number | null;
    resultSummary?: Record<string, unknown>;
    errorCode?: string | null;
    errorMessage?: string | null;
  }): Promise<AutomationRunRecord>;
  listRuns(limit?: number): Promise<AutomationRunRecord[]>;
  findRunById(runId: string): Promise<AutomationRunRecord | null>;

  createDeadLetter(params: {
    automationRunId: string;
    jobKey: string;
    failureReason: string;
    failureDetails: Record<string, unknown>;
    originalPayload: Record<string, unknown>;
    retryCount: number;
  }): Promise<AutomationDeadLetterRecord>;
  listDeadLetters(onlyUnresolved?: boolean): Promise<AutomationDeadLetterRecord[]>;
  resolveDeadLetter(deadLetterId: string, actorId: string): Promise<AutomationDeadLetterRecord>;
}

function mapSchedule(row: typeof automationSchedules.$inferSelect): AutomationScheduleRecord {
  return {
    ...row,
    scheduleType: row.scheduleType as AutomationScheduleType,
  };
}

function mapRun(row: typeof automationRuns.$inferSelect): AutomationRunRecord {
  return {
    ...row,
    executionType: row.executionType as AutomationExecutionType,
    status: row.status as AutomationStatus,
  };
}

export function createDrizzleAutomationsRepository(): AutomationsRepository {
  return {
    async listSchedules() {
      const db = getDb();
      const rows = await db.select().from(automationSchedules).orderBy(automationSchedules.jobKey);
      return rows.map(mapSchedule);
    },

    async findScheduleByJobKey(jobKey) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(automationSchedules)
        .where(eq(automationSchedules.jobKey, jobKey))
        .limit(1);
      return row ? mapSchedule(row) : null;
    },

    async createSchedule(input, actorId) {
      const db = getDb();
      const [inserted] = await db
        .insert(automationSchedules)
        .values({
          jobKey: input.jobKey,
          name: input.name,
          description: input.description ?? null,
          enabled: input.enabled,
          scheduleType: input.scheduleType,
          cronExpression: input.cronExpression ?? null,
          timezone: input.timezone,
          configuration: input.configuration,
          nextRunAt: input.nextRunAt ? new Date(input.nextRunAt) : null,
          createdBy: actorId,
          updatedBy: actorId,
        })
        .onConflictDoNothing({ target: automationSchedules.jobKey })
        .returning();
      if (!inserted) {
        throw new ConflictError(`A schedule for jobKey "${input.jobKey}" already exists.`);
      }
      return mapSchedule(inserted);
    },

    async updateSchedule(scheduleId, input, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(automationSchedules)
        .set({
          ...(input.name !== undefined ? { name: input.name } : {}),
          ...(input.description !== undefined ? { description: input.description } : {}),
          ...(input.enabled !== undefined ? { enabled: input.enabled } : {}),
          ...(input.scheduleType !== undefined ? { scheduleType: input.scheduleType } : {}),
          ...(input.cronExpression !== undefined ? { cronExpression: input.cronExpression } : {}),
          ...(input.timezone !== undefined ? { timezone: input.timezone } : {}),
          ...(input.configuration !== undefined ? { configuration: input.configuration } : {}),
          ...(input.nextRunAt !== undefined
            ? { nextRunAt: input.nextRunAt ? new Date(input.nextRunAt) : null }
            : {}),
          updatedBy: actorId,
          updatedAt: new Date(),
        })
        .where(eq(automationSchedules.id, scheduleId))
        .returning();
      if (!updated) throw new NotFoundError("Automation schedule not found.");
      return mapSchedule(updated);
    },

    async touchScheduleLastRun(scheduleId, lastRunAt) {
      const db = getDb();
      await db
        .update(automationSchedules)
        .set({ lastRunAt, updatedAt: new Date() })
        .where(eq(automationSchedules.id, scheduleId));
    },

    async createOrGetRun(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [inserted] = await tx
          .insert(automationRuns)
          .values({
            scheduleId: params.scheduleId,
            jobKey: params.jobKey,
            executionType: params.executionType,
            status: "PENDING",
            idempotencyKey: params.idempotencyKey,
            triggeredBy: params.triggeredBy,
            inputSummary: params.inputSummary,
          })
          .onConflictDoNothing({ target: automationRuns.idempotencyKey })
          .returning();

        if (inserted) {
          return { run: mapRun(inserted), created: true };
        }

        const [existing] = await tx
          .select()
          .from(automationRuns)
          .where(eq(automationRuns.idempotencyKey, params.idempotencyKey))
          .for("update")
          .limit(1);
        if (!existing) throw new Error("Failed to resolve idempotent automation run.");
        return { run: mapRun(existing), created: false };
      });
    },

    async transitionRun(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(automationRuns)
          .where(eq(automationRuns.id, params.runId))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Automation run not found.");

        const fromStatus = current.status as AutomationStatus;
        assertValidAutomationTransition(fromStatus, params.toStatus);

        const [updated] = await tx
          .update(automationRuns)
          .set({
            status: params.toStatus,
            ...(params.attemptNumber !== undefined ? { attemptNumber: params.attemptNumber } : {}),
            ...(params.startedAt !== undefined ? { startedAt: params.startedAt } : {}),
            ...(params.completedAt !== undefined ? { completedAt: params.completedAt } : {}),
            ...(params.durationMs !== undefined ? { durationMs: params.durationMs } : {}),
            ...(params.resultSummary !== undefined ? { resultSummary: params.resultSummary } : {}),
            ...(params.errorCode !== undefined ? { errorCode: params.errorCode } : {}),
            ...(params.errorMessage !== undefined ? { errorMessage: params.errorMessage } : {}),
          })
          .where(eq(automationRuns.id, params.runId))
          .returning();
        if (!updated) throw new NotFoundError("Automation run not found.");
        return mapRun(updated);
      });
    },

    async listRuns(limit = 50) {
      const db = getDb();
      const rows = await db
        .select()
        .from(automationRuns)
        .orderBy(desc(automationRuns.createdAt))
        .limit(limit);
      return rows.map(mapRun);
    },

    async findRunById(runId) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(automationRuns)
        .where(eq(automationRuns.id, runId))
        .limit(1);
      return row ? mapRun(row) : null;
    },

    async createDeadLetter(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(automationDeadLetters)
        .values({
          automationRunId: params.automationRunId,
          jobKey: params.jobKey,
          failureReason: params.failureReason.slice(0, 500),
          failureDetails: params.failureDetails,
          originalPayload: params.originalPayload,
          retryCount: params.retryCount,
        })
        .onConflictDoUpdate({
          target: automationDeadLetters.automationRunId,
          set: {
            failureReason: params.failureReason.slice(0, 500),
            failureDetails: params.failureDetails,
            retryCount: sql`GREATEST(${automationDeadLetters.retryCount}, ${params.retryCount})`,
            updatedAt: new Date(),
          },
        })
        .returning();
      if (!inserted) throw new Error("Failed to record dead letter.");
      return inserted;
    },

    async listDeadLetters(onlyUnresolved = false) {
      const db = getDb();
      const rows = await db
        .select()
        .from(automationDeadLetters)
        .where(onlyUnresolved ? isNull(automationDeadLetters.resolvedAt) : undefined)
        .orderBy(desc(automationDeadLetters.createdAt))
        .limit(50);
      return rows;
    },

    async resolveDeadLetter(deadLetterId, actorId) {
      const db = getDb();
      const [updated] = await db
        .update(automationDeadLetters)
        .set({
          resolvedAt: new Date(),
          resolvedBy: actorId,
          updatedAt: new Date(),
        })
        .where(
          and(eq(automationDeadLetters.id, deadLetterId), isNull(automationDeadLetters.resolvedAt)),
        )
        .returning();
      if (!updated) throw new NotFoundError("Unresolved dead-letter record not found.");
      return updated;
    },
  };
}
