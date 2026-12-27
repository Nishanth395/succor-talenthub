import "server-only";

import type { AuditLogWriter } from "@/lib/auth/session";
import {
  type AutomationHandlerRegistry,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import { createDrizzleInterviewConfirmationsRepository } from "@/modules/interview-confirmations/repository";
import { createInterviewConfirmationsService } from "@/modules/interview-confirmations/service";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";

export const INTERVIEW_REMINDERS_JOB_KEY = "interview.confirmation_reminders";

/**
 * Extends D2's diagnostic registry with the Phase D3 interview confirmation reminder handler.
 * Runs strictly in DRY_RUN mode (zero real emails sent).
 */
export function createPhaseD3AutomationRegistry(params: {
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}): AutomationHandlerRegistry {
  const registry = createDefaultDiagnosticRegistry();

  registry.register({
    jobKey: INTERVIEW_REMINDERS_JOB_KEY,
    description:
      "DRY_RUN sweep sending upcoming 30-min demo/interview reminders & marking NO_RESPONSE.",
    dryRunOnly: true,
    async execute(ctx) {
      const service = createInterviewConfirmationsService({
        repository: createDrizzleInterviewConfirmationsRepository(),
        auditWriter: params.auditWriter,
        notificationsDeps: params.notificationsDeps,
      });
      const summary = await service.runReminderSweep(`auto:${ctx.runId}`);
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
