import "server-only";

import type { AuditLogWriter } from "@/lib/auth/session";
import {
  type AutomationHandlerRegistry,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import { createDrizzleJobAlertsRepository } from "@/modules/job-alerts/repository";
import { createJobAlertsService } from "@/modules/job-alerts/service";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";

export const JOB_ALERTS_JOB_KEY = "job_alerts.evaluate";

/**
 * Registers the Phase D6 intelligent job alerts handler into D2 automation engine.
 * Runs strictly in DRY_RUN mode (zero real emails sent).
 */
export function createPhaseD6AutomationRegistry(params: {
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}): AutomationHandlerRegistry {
  const registry = createDefaultDiagnosticRegistry();

  registry.register({
    jobKey: JOB_ALERTS_JOB_KEY,
    description:
      "DRY_RUN intelligent job alert evaluation reusing Phase C evaluateCandidateMatch().",
    dryRunOnly: true,
    async execute(ctx) {
      const service = createJobAlertsService({
        repository: createDrizzleJobAlertsRepository(),
        auditWriter: params.auditWriter,
        notificationsDeps: params.notificationsDeps,
      });
      const summary = await service.evaluateJobAlerts({
        requestId: `auto:${ctx.runId}`,
        automationRunId: ctx.runId,
      });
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
