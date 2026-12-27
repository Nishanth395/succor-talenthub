import "server-only";

import type { AutomationExecutionMode } from "@/modules/automations/schemas";

export interface AutomationHandlerContext {
  runId: string;
  jobKey: string;
  mode: AutomationExecutionMode;
  attemptNumber: number;
  payload: Record<string, unknown>;
}

export interface AutomationHandlerResult {
  summary: Record<string, unknown>;
}

export class AutomationJobError extends Error {
  public readonly code: string;
  public readonly retryable: boolean;

  constructor(code: string, message: string, retryable: boolean) {
    super(message);
    this.name = "AutomationJobError";
    this.code = code;
    this.retryable = retryable;
  }
}

export interface RegisteredAutomationHandler {
  jobKey: string;
  description: string;
  dryRunOnly: boolean;
  execute(ctx: AutomationHandlerContext): Promise<AutomationHandlerResult>;
}

export interface AutomationHandlerRegistry {
  register(handler: RegisteredAutomationHandler): void;
  get(jobKey: string): RegisteredAutomationHandler | null;
  list(): Array<Pick<RegisteredAutomationHandler, "jobKey" | "description" | "dryRunOnly">>;
}

export function createAutomationHandlerRegistry(): AutomationHandlerRegistry {
  const map = new Map<string, RegisteredAutomationHandler>();
  return {
    register(handler) {
      map.set(handler.jobKey, handler);
    },
    get(jobKey) {
      return map.get(jobKey) ?? null;
    },
    list() {
      return Array.from(map.values()).map((h) => ({
        jobKey: h.jobKey,
        description: h.description,
        dryRunOnly: h.dryRunOnly,
      }));
    },
  };
}

/**
 * Registers ONLY safe DRY_RUN diagnostic handlers for Phase D2 verification.
 * Business workflows (demo reminders, timesheets, vendor payments, job alerts)
 * remain intentionally unregistered until their dedicated phases are approved.
 */
export function createDefaultDiagnosticRegistry(): AutomationHandlerRegistry {
  const registry = createAutomationHandlerRegistry();

  registry.register({
    jobKey: "system.dry_run_ok",
    description: "Diagnostic DRY_RUN handler that verifies successful execution & audit logging.",
    dryRunOnly: true,
    async execute(ctx) {
      return {
        summary: {
          simulated: true,
          mode: ctx.mode,
          attemptNumber: ctx.attemptNumber,
          message: "DRY_RUN succeeded with zero external side effects.",
        },
      };
    },
  });

  registry.register({
    jobKey: "system.dry_run_retryable",
    description: "Diagnostic DRY_RUN handler demonstrating retryable backoff & dead-lettering.",
    dryRunOnly: true,
    async execute() {
      throw new AutomationJobError(
        "SIMULATED_TRANSIENT_FAILURE",
        "Simulated transient downstream timeout (DRY_RUN).",
        true,
      );
    },
  });

  registry.register({
    jobKey: "system.dry_run_permanent_fail",
    description:
      "Diagnostic DRY_RUN handler demonstrating immediate permanent failure dead-letter.",
    dryRunOnly: true,
    async execute() {
      throw new AutomationJobError(
        "SIMULATED_PERMANENT_FAILURE",
        "Simulated non-retryable configuration error (DRY_RUN).",
        false,
      );
    },
  });

  return registry;
}
