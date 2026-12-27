import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

/**
 * Generates a cryptographically strong URL-safe confirmation token.
 * Raw tokens must NEVER be stored in PostgreSQL or written to logs.
 */
export function generateConfirmationToken(): string {
  return randomBytes(32).toString("base64url");
}

/** Computes a 64-character lowercase SHA-256 hex digest of a raw confirmation token. */
export function hashConfirmationToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

/** Constant-time comparison for two hex-encoded SHA-256 token hashes. */
export function verifyTokenHashConstantTime(providedHash: string, storedHash: string): boolean {
  if (providedHash.length !== 64 || storedHash.length !== 64) return false;
  try {
    const a = Buffer.from(providedHash, "hex");
    const b = Buffer.from(storedHash, "hex");
    if (a.length !== 32 || b.length !== 32) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export type ReminderScheduleResult =
  | { kind: "PAST" }
  | { kind: "IMMEDIATE"; reminderFor: Date }
  | { kind: "SCHEDULED"; reminderFor: Date };

/**
 * Calculates reminder timing in UTC from actual interview timestamp:
 * - Past/current interview -> PAST (never create past-due reminders)
 * - Less than `leadMinutes` ahead -> IMMEDIATE (still upcoming so candidate can respond)
 * - >= `leadMinutes` ahead -> SCHEDULED at `scheduledAt - leadMinutes`
 */
export function computeReminderSchedule(params: {
  scheduledAt: Date;
  now?: Date;
  leadMinutes?: number;
}): ReminderScheduleResult {
  const now = params.now ?? new Date();
  const leadMinutes = params.leadMinutes ?? 30;
  const diffMs = params.scheduledAt.getTime() - now.getTime();
  if (diffMs <= 0) {
    return { kind: "PAST" };
  }
  const leadMs = leadMinutes * 60_000;
  if (diffMs < leadMs) {
    return { kind: "IMMEDIATE", reminderFor: new Date(now.getTime()) };
  }
  return { kind: "SCHEDULED", reminderFor: new Date(params.scheduledAt.getTime() - leadMs) };
}

/** Computes token expiry capped at the interview start time (never usable after start). */
export function computeTokenExpiry(params: {
  scheduledAt: Date;
  now?: Date;
  ttlHours?: number;
}): Date {
  const now = params.now ?? new Date();
  const ttlHours = params.ttlHours ?? 48;
  const maxByTtl = now.getTime() + ttlHours * 3_600_000;
  return new Date(Math.min(maxByTtl, params.scheduledAt.getTime()));
}

/** Formats a UTC timestamp in an IANA timezone safely (handles DST transitions). */
export function formatDateInTimezone(date: Date, timezone = "Asia/Kolkata"): string {
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  } catch {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: "UTC",
      dateStyle: "medium",
      timeStyle: "short",
    }).format(date);
  }
}

/**
 * Simple sliding-window in-memory rate limiter for public confirmation endpoints.
 */
export function createRateLimiter(options: { maxRequests: number; windowMs: number }) {
  const buckets = new Map<string, number[]>();
  return {
    check(key: string, nowMs = Date.now()): boolean {
      const cutoff = nowMs - options.windowMs;
      const recent = (buckets.get(key) ?? []).filter((ts) => ts > cutoff);
      if (recent.length >= options.maxRequests) {
        buckets.set(key, recent);
        return false;
      }
      recent.push(nowMs);
      buckets.set(key, recent);
      return true;
    },
  };
}
