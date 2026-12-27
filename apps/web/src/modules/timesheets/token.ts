import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export function generateTimesheetSubmissionToken(): string {
  return randomBytes(32).toString("base64url");
}

export function hashTimesheetToken(rawToken: string): string {
  return createHash("sha256").update(rawToken, "utf8").digest("hex");
}

export function verifyTimesheetTokenHash(providedHash: string, storedHash: string): boolean {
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

export function createTimesheetRateLimiter(options: { maxRequests: number; windowMs: number }) {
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
