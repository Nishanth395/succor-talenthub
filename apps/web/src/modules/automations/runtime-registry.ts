import "server-only";

import type { AuditLogWriter } from "@/lib/auth/session";
import {
  type AutomationHandlerRegistry,
  createDefaultDiagnosticRegistry,
} from "@/modules/automations/handlers";
import {
  createPhaseD3AutomationRegistry,
  INTERVIEW_REMINDERS_JOB_KEY,
} from "@/modules/interview-confirmations/handler";
import { createPhaseD6AutomationRegistry, JOB_ALERTS_JOB_KEY } from "@/modules/job-alerts/handler";
import type { NotificationsServiceDeps } from "@/modules/notifications/service";
import {
  createPhaseD4AutomationRegistry,
  TIMESHEET_REMINDERS_JOB_KEY,
} from "@/modules/timesheets/handler";
import {
  createPhaseD5AutomationRegistry,
  VENDOR_PAYMENT_REMINDERS_JOB_KEY,
} from "@/modules/vendors-payments/handler";

export interface RuntimeAutomationRegistryParams {
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}

/**
 * Shared runtime automation registry exposing D2 diagnostic handlers plus all
 * approved DRY_RUN business handlers (D3, D4, D5, D6).
 *
 * Enforces:
 * - Zero duplicate handler keys across modules.
 * - Every business workflow handler remains strictly `dryRunOnly: true`.
 */
export function createRuntimeAutomationRegistry(
  params: RuntimeAutomationRegistryParams,
): AutomationHandlerRegistry {
  const registry = createDefaultDiagnosticRegistry();

  const businessSources = [
    {
      key: INTERVIEW_REMINDERS_JOB_KEY,
      build: () => createPhaseD3AutomationRegistry(params),
    },
    {
      key: TIMESHEET_REMINDERS_JOB_KEY,
      build: () => createPhaseD4AutomationRegistry(params),
    },
    {
      key: VENDOR_PAYMENT_REMINDERS_JOB_KEY,
      build: () => createPhaseD5AutomationRegistry(params),
    },
    {
      key: JOB_ALERTS_JOB_KEY,
      build: () => createPhaseD6AutomationRegistry(params),
    },
  ];

  for (const source of businessSources) {
    const handler = source.build().get(source.key);
    if (!handler) {
      throw new Error(`Expected automation handler "${source.key}" to be registered.`);
    }
    if (!handler.dryRunOnly) {
      throw new Error(`Automation handler "${source.key}" must remain dryRunOnly.`);
    }
    if (registry.get(handler.jobKey)) {
      throw new Error(`Duplicate automation handler key detected: "${handler.jobKey}".`);
    }
    registry.register(handler);
  }

  return registry;
}
