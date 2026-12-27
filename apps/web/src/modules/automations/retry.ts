import { AppError } from "@/lib/errors";
import {
  ALLOWED_AUTOMATION_TRANSITIONS,
  type AutomationStatus,
} from "@/modules/automations/schemas";

export interface RetryPolicy {
  maxAttempts: number;
  baseDelayMs: number;
  maxDelayMs: number;
}

export const DEFAULT_RETRY_POLICY: Readonly<RetryPolicy> = {
  maxAttempts: 3,
  baseDelayMs: 1_000,
  maxDelayMs: 60_000,
};

/**
 * Pure exponential backoff calculation (`base * 2^(attempt - 1)`), capped at `maxDelayMs`.
 */
export function computeBackoffDelayMs(
  attemptNumber: number,
  policy: RetryPolicy = DEFAULT_RETRY_POLICY,
): number {
  const safeAttempt = Math.max(1, Math.trunc(attemptNumber));
  const raw = policy.baseDelayMs * Math.pow(2, safeAttempt - 1);
  return Math.min(Math.max(0, raw), policy.maxDelayMs);
}

export function canTransitionAutomationStatus(
  from: AutomationStatus,
  to: AutomationStatus,
): boolean {
  return ALLOWED_AUTOMATION_TRANSITIONS[from].includes(to);
}

export function assertValidAutomationTransition(
  from: AutomationStatus,
  to: AutomationStatus,
): void {
  if (!canTransitionAutomationStatus(from, to)) {
    throw new AppError(
      "INVALID_AUTOMATION_TRANSITION",
      `Cannot transition automation run from ${from} to ${to}.`,
      409,
    );
  }
}

export function shouldRetryFailure(params: {
  retryable: boolean;
  attemptNumber: number;
  maxAttempts: number;
}): boolean {
  if (!params.retryable) return false;
  return params.attemptNumber < params.maxAttempts;
}

const SENSITIVE_KEY_RE = /secret|token|password|api[_-]?key|authorization|cookie|email|phone/i;

/**
 * Redacts potentially sensitive keys before persisting summaries or dead-letter payloads.
 */
export function sanitizeAutomationPayload(
  payload: Record<string, unknown>,
): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(payload)) {
    if (SENSITIVE_KEY_RE.test(key)) {
      out[key] = "[REDACTED]";
    } else if (value && typeof value === "object" && !Array.isArray(value)) {
      out[key] = sanitizeAutomationPayload(value as Record<string, unknown>);
    } else {
      out[key] = value;
    }
  }
  return out;
}
