import "server-only";

import type { AuditLogWriter } from "@/lib/auth/session";
import {
  type AutomationHandlerRegistry,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";
import { createDrizzleTimesheetsRepository } from "@/modules/timesheets/repository";
import { createTimesheetsService } from "@/modules/timesheets/service";

export const TIMESHEET_REMINDERS_JOB_KEY = "timesheets.weekly_reminders";
export const TIMESHEET_DEFAULT_CRON = "0 9 * * 1";
export const TIMESHEET_DEFAULT_TIMEZONE = "Asia/Kolkata";

/**
 * Registers the Phase D4 weekly timesheet reminder & overdue escalation handler
 * into the D2 automation engine strictly in DRY_RUN mode.
 */
export function createPhaseD4AutomationRegistry(params: {
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}): AutomationHandlerRegistry {
  const registry = createDefaultDiagnosticRegistry();

  registry.register({
    jobKey: TIMESHEET_REMINDERS_JOB_KEY,
    description:
      "DRY_RUN weekly Monday 09:00 Asia/Kolkata timesheet reminders & overdue escalation sweep.",
    dryRunOnly: true,
    async execute(ctx) {
      const service = createTimesheetsService({
        repository: createDrizzleTimesheetsRepository(),
        auditWriter: params.auditWriter,
        notificationsDeps: params.notificationsDeps,
      });
      const summary = await service.runWeeklyReminderSweep(
        `auto:${ctx.runId}`,
        new Date(),
        ctx.runId,
      );
      return {
        summary: {
          simulated: true,
          mode: ctx.mode,
          ...summary,
        },
      };
    },
  });

  return registry;
}
