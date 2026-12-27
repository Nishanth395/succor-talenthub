import { ValidationError } from "@/lib/errors";
import type { TimesheetEntryInput } from "@/modules/timesheets/schemas";

const DAY_MS = 86_400_000;

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

/** Parses YYYY-MM-DD as UTC midnight Date safely (no local DST drift). */
export function parseIsoDateUtc(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  if (!y || !m || !d) throw new ValidationError(`Invalid date: ${dateStr}`);
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) {
    throw new ValidationError(`Invalid calendar date: ${dateStr}`);
  }
  return dt;
}

/** Formats a UTC Date as YYYY-MM-DD. */
export function formatIsoDateUtc(date: Date): string {
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
}

/** Returns local YYYY-MM-DD, weekday, and hour/minute in an IANA timezone (DST-safe). */
export function getLocalCalendarParts(
  now: Date,
  timezone = "Asia/Kolkata",
): { dateStr: string; weekday: string; hour: number; minute: number } {
  const formatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  });
  const parts = formatter.formatToParts(now);
  const pick = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    dateStr: `${pick("year")}-${pick("month")}-${pick("day")}`,
    weekday: pick("weekday").toUpperCase().slice(0, 3),
    hour: Number(pick("hour")) % 24,
    minute: Number(pick("minute")),
  };
}

/**
 * Returns the Monday–Sunday weekly period containing the given date (YYYY-MM-DD).
 * Defaults to the organization timezone (Asia/Kolkata).
 */
export function getWeekPeriodForDate(
  dateOrIso: Date | string,
  timezone = "Asia/Kolkata",
): { periodStart: string; periodEnd: string } {
  const dateStr =
    typeof dateOrIso === "string" ? dateOrIso : getLocalCalendarParts(dateOrIso, timezone).dateStr;
  const dt = parseIsoDateUtc(dateStr);
  // getUTCDay(): 0 = Sun, 1 = Mon ... 6 = Sat -> offset back to Monday.
  const day = dt.getUTCDay();
  const diffToMonday = day === 0 ? -6 : 1 - day;
  const monday = new Date(dt.getTime() + diffToMonday * DAY_MS);
  const sunday = new Date(monday.getTime() + 6 * DAY_MS);
  return {
    periodStart: formatIsoDateUtc(monday),
    periodEnd: formatIsoDateUtc(sunday),
  };
}

/**
 * Returns the previous Monday–Sunday period (used for Monday 09:00 reminders).
 */
export function getPreviousWeekPeriod(
  now: Date,
  timezone = "Asia/Kolkata",
): { periodStart: string; periodEnd: string } {
  const current = getWeekPeriodForDate(now, timezone);
  const prevMonday = new Date(parseIsoDateUtc(current.periodStart).getTime() - 7 * DAY_MS);
  const prevSunday = new Date(prevMonday.getTime() + 6 * DAY_MS);
  return {
    periodStart: formatIsoDateUtc(prevMonday),
    periodEnd: formatIsoDateUtc(prevSunday),
  };
}

/** Checks whether the given instant is on or after Monday 09:00 in the configured timezone. */
export function isMondayReminderWindow(now: Date, timezone = "Asia/Kolkata"): boolean {
  const parts = getLocalCalendarParts(now, timezone);
  return parts.weekday === "MON" && parts.hour >= 9;
}

/** Computes rounded total hours across daily entries and validates dates fall inside the period. */
export function validateAndSumEntries(params: {
  entries: readonly TimesheetEntryInput[];
  periodStart: string;
  periodEnd: string;
}): number {
  const startMs = parseIsoDateUtc(params.periodStart).getTime();
  const endMs = parseIsoDateUtc(params.periodEnd).getTime();
  if (endMs < startMs) {
    throw new ValidationError("periodEnd must be on or after periodStart.");
  }
  const spanDays = Math.round((endMs - startMs) / DAY_MS);
  if (spanDays > 13) {
    throw new ValidationError("Timesheet period cannot exceed 14 days.");
  }

  let total = 0;
  const seen = new Set<string>();
  for (const entry of params.entries) {
    const entryMs = parseIsoDateUtc(entry.entryDate).getTime();
    if (entryMs < startMs || entryMs > endMs) {
      throw new ValidationError(
        `Entry date ${entry.entryDate} is outside period ${params.periodStart} to ${params.periodEnd}.`,
      );
    }
    const key = `${entry.entryDate}:${entry.entryType}`;
    if (seen.has(key)) {
      throw new ValidationError(`Duplicate entry for ${entry.entryDate} (${entry.entryType}).`);
    }
    seen.add(key);
    total += entry.hours;
  }
  if (total > 168) {
    throw new ValidationError("Total weekly hours cannot exceed 168.");
  }
  return Math.round(total * 100) / 100;
}

/** Returns whole days elapsed past the end of the timesheet period. */
export function daysPastPeriodEnd(periodEnd: string, now: Date, timezone = "Asia/Kolkata"): number {
  const todayStr = getLocalCalendarParts(now, timezone).dateStr;
  const diffMs = parseIsoDateUtc(todayStr).getTime() - parseIsoDateUtc(periodEnd).getTime();
  return Math.floor(diffMs / DAY_MS);
}
