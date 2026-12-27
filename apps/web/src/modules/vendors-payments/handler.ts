import "server-only";

import type { AuditLogWriter } from "@/lib/auth/session";
import {
  type AutomationHandlerRegistry,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";
import { createDrizzleVendorsPaymentsRepository } from "@/modules/vendors-payments/repository";
import { createVendorsPaymentsService } from "@/modules/vendors-payments/service";

export const VENDOR_PAYMENT_REMINDERS_JOB_KEY = "vendors.payment_reminders";
export const VENDOR_PAYMENT_DEFAULT_CRON = "0 9 * * *";
export const VENDOR_PAYMENT_DEFAULT_TIMEZONE = "Asia/Kolkata";

/**
 * Registers the Phase D5 vendor payment due-date reminder & overdue escalation handler
 * into the D2 automation engine strictly in DRY_RUN mode.
 */
export function createPhaseD5AutomationRegistry(params: {
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}): AutomationHandlerRegistry {
  const registry = createDefaultDiagnosticRegistry();

  registry.register({
    jobKey: VENDOR_PAYMENT_REMINDERS_JOB_KEY,
    description:
      "DRY_RUN daily vendor payment reminders (7/3/1/0 days) & HR/Super Admin overdue escalations.",
    dryRunOnly: true,
    async execute(ctx) {
      const service = createVendorsPaymentsService({
        repository: createDrizzleVendorsPaymentsRepository(),
        auditWriter: params.auditWriter,
        notificationsDeps: params.notificationsDeps,
      });
      const summary = await service.runPaymentReminderSweep(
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
