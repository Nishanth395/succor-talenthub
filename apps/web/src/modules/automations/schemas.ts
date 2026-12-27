import { z } from "zod";

export const AUTOMATION_STATUSES = [
  "PENDING",
  "RUNNING",
  "SUCCEEDED",
  "FAILED",
  "RETRYING",
  "CANCELLED",
  "DEAD_LETTERED",
] as const;
export type AutomationStatus = (typeof AUTOMATION_STATUSES)[number];

export const AUTOMATION_EXECUTION_TYPES = ["SCHEDULED", "MANUAL", "RETRY", "DRY_RUN"] as const;
export type AutomationExecutionType = (typeof AUTOMATION_EXECUTION_TYPES)[number];

export const AUTOMATION_SCHEDULE_TYPES = ["CRON", "INTERVAL", "MANUAL"] as const;
export type AutomationScheduleType = (typeof AUTOMATION_SCHEDULE_TYPES)[number];

export const AUTOMATION_EXECUTION_MODES = ["DRY_RUN", "PRODUCTION"] as const;
export type AutomationExecutionMode = (typeof AUTOMATION_EXECUTION_MODES)[number];

/**
 * Documented state machine for `automation_runs.status`:
 *   PENDING       -> RUNNING | CANCELLED
 *   RUNNING       -> SUCCEEDED | RETRYING | FAILED | DEAD_LETTERED | CANCELLED
 *   RETRYING      -> RUNNING | CANCELLED | DEAD_LETTERED
 *   FAILED        -> RETRYING | DEAD_LETTERED
 *   SUCCEEDED     -> (terminal)
 *   CANCELLED     -> (terminal)
 *   DEAD_LETTERED -> (terminal; manual resolution tracked on automation_dead_letters)
 */
export const ALLOWED_AUTOMATION_TRANSITIONS: Readonly<
  Record<AutomationStatus, readonly AutomationStatus[]>
> = {
  PENDING: ["RUNNING", "CANCELLED"],
  RUNNING: ["SUCCEEDED", "RETRYING", "FAILED", "DEAD_LETTERED", "CANCELLED"],
  RETRYING: ["RUNNING", "CANCELLED", "DEAD_LETTERED"],
  FAILED: ["RETRYING", "DEAD_LETTERED"],
  SUCCEEDED: [],
  CANCELLED: [],
  DEAD_LETTERED: [],
};

export const JOB_KEY_RE = /^[a-z0-9][a-z0-9._-]{1,79}$/;

export const createAutomationScheduleSchema = z
  .object({
    jobKey: z
      .string()
      .trim()
      .regex(JOB_KEY_RE, "jobKey must be lowercase alphanumeric with '.', '_', or '-'."),
    name: z.string().trim().min(2).max(120),
    description: z.string().trim().max(500).nullable().optional(),
    enabled: z.boolean().default(false),
    scheduleType: z.enum(AUTOMATION_SCHEDULE_TYPES).default("CRON"),
    cronExpression: z.string().trim().max(100).nullable().optional(),
    timezone: z.string().trim().min(2).max(80).default("Asia/Kolkata"),
    configuration: z.record(z.string(), z.unknown()).default({}),
    nextRunAt: z.string().datetime().nullable().optional(),
  })
  .strict();

export const updateAutomationScheduleSchema = z
  .object({
    name: z.string().trim().min(2).max(120).optional(),
    description: z.string().trim().max(500).nullable().optional(),
    enabled: z.boolean().optional(),
    scheduleType: z.enum(AUTOMATION_SCHEDULE_TYPES).optional(),
    cronExpression: z.string().trim().max(100).nullable().optional(),
    timezone: z.string().trim().min(2).max(80).optional(),
    configuration: z.record(z.string(), z.unknown()).optional(),
    nextRunAt: z.string().datetime().nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export const triggerAutomationRunSchema = z
  .object({
    jobKey: z.string().trim().regex(JOB_KEY_RE),
    idempotencyKey: z.string().trim().min(3).max(200).optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
    maxAttempts: z.number().int().min(1).max(10).default(3),
    confirmDryRun: z.literal(true, {
      error: "Explicit confirmation is required to trigger a dry-run execution.",
    }),
  })
  .strict();

export const internalRunPayloadSchema = z
  .object({
    idempotencyKey: z.string().trim().min(3).max(200).optional(),
    payload: z.record(z.string(), z.unknown()).default({}),
    maxAttempts: z.number().int().min(1).max(10).default(3),
  })
  .strict();

export type CreateAutomationScheduleInput = z.infer<typeof createAutomationScheduleSchema>;
export type UpdateAutomationScheduleInput = z.infer<typeof updateAutomationScheduleSchema>;
export type TriggerAutomationRunInput = z.infer<typeof triggerAutomationRunSchema>;
