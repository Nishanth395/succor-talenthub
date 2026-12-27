import { ValidationError } from "@/lib/errors";
import {
  formatIsoDateUtc,
  getLocalCalendarParts,
  parseIsoDateUtc,
} from "@/modules/timesheets/periods";
import type { DueDateBasis, PaymentTermsType } from "@/modules/vendors-payments/schemas";

const DAY_MS = 86_400_000;

export const TERM_TYPE_DEFAULT_DAYS: Readonly<Record<Exclude<PaymentTermsType, "CUSTOM">, number>> =
  {
    NET_7: 7,
    NET_15: 15,
    NET_30: 30,
    NET_45: 45,
    NET_60: 60,
  };

export type AgeingBucket = "CURRENT" | "DAYS_1_30" | "DAYS_31_60" | "DAYS_61_90" | "DAYS_90_PLUS";

export function resolvePaymentTermDays(type: PaymentTermsType, customDays?: number): number {
  if (type === "CUSTOM") {
    if (
      customDays === undefined ||
      !Number.isInteger(customDays) ||
      customDays < 0 ||
      customDays > 365
    ) {
      throw new ValidationError("CUSTOM payment terms require paymentTermsDays between 0 and 365.");
    }
    return customDays;
  }
  return TERM_TYPE_DEFAULT_DAYS[type];
}

function isWeekend(dt: Date): boolean {
  const day = dt.getUTCDay();
  return day === 0 || day === 6;
}

/**
 * Calculates payment due date from invoice or received date using configurable terms,
 * optional weekend skipping, and optional ISO holiday dates (`YYYY-MM-DD`).
 */
export function calculatePaymentDueDate(params: {
  invoiceDate: string;
  receivedDate: string;
  basis: DueDateBasis;
  termsType: PaymentTermsType;
  customDays?: number;
  skipWeekends?: boolean;
  holidays?: readonly string[];
}): { dueDate: string; effectiveDays: number } {
  const baseDateStr = params.basis === "RECEIVED_DATE" ? params.receivedDate : params.invoiceDate;
  const effectiveDays = resolvePaymentTermDays(params.termsType, params.customDays);
  const holidaySet = new Set(params.holidays ?? []);

  let cursor = new Date(parseIsoDateUtc(baseDateStr).getTime() + effectiveDays * DAY_MS);
  if (params.skipWeekends || holidaySet.size > 0) {
    let guard = 0;
    while (guard < 30) {
      const iso = formatIsoDateUtc(cursor);
      const blockedByWeekend = Boolean(params.skipWeekends) && isWeekend(cursor);
      const blockedByHoliday = holidaySet.has(iso);
      if (!blockedByWeekend && !blockedByHoliday) break;
      cursor = new Date(cursor.getTime() + DAY_MS);
      guard += 1;
    }
  }
  return { dueDate: formatIsoDateUtc(cursor), effectiveDays };
}

/** Returns whole calendar days until due date (negative when overdue) in org timezone. */
export function daysUntilDueDate(
  dueDate: string,
  now = new Date(),
  timezone = "Asia/Kolkata",
): number {
  const todayStr = getLocalCalendarParts(now, timezone).dateStr;
  const diffMs = parseIsoDateUtc(dueDate).getTime() - parseIsoDateUtc(todayStr).getTime();
  return Math.round(diffMs / DAY_MS);
}

export function classifyAgeingBucket(daysOverdue: number): AgeingBucket {
  if (daysOverdue <= 0) return "CURRENT";
  if (daysOverdue <= 30) return "DAYS_1_30";
  if (daysOverdue <= 60) return "DAYS_31_60";
  if (daysOverdue <= 90) return "DAYS_61_90";
  return "DAYS_90_PLUS";
}
