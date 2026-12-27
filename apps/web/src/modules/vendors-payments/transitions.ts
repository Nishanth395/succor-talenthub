import { ConflictError } from "@/lib/errors";
import type {
  InvoiceApprovalStatus,
  VendorPaymentStatus,
} from "@/modules/vendors-payments/schemas";

/**
 * Explicit 9-state vendor payment obligation state machine.
 * Enforced server-side inside DB transactions with `.for("update")` locking.
 */
export const ALLOWED_PAYMENT_TRANSITIONS: Readonly<
  Record<VendorPaymentStatus, readonly VendorPaymentStatus[]>
> = {
  DRAFT: ["PENDING_APPROVAL", "ON_HOLD", "CANCELLED"],
  PENDING_APPROVAL: ["APPROVED", "ON_HOLD", "CANCELLED", "DRAFT"],
  APPROVED: ["SCHEDULED", "PARTIALLY_PAID", "PAID", "OVERDUE", "ON_HOLD", "CANCELLED"],
  SCHEDULED: ["PARTIALLY_PAID", "PAID", "OVERDUE", "ON_HOLD", "CANCELLED"],
  PARTIALLY_PAID: ["PARTIALLY_PAID", "PAID", "OVERDUE", "ON_HOLD"],
  OVERDUE: ["PARTIALLY_PAID", "PAID", "SCHEDULED", "ON_HOLD", "CANCELLED"],
  ON_HOLD: ["PENDING_APPROVAL", "APPROVED", "SCHEDULED", "CANCELLED"],
  PAID: [],
  CANCELLED: [],
};

export const TERMINAL_PAYMENT_STATUSES: ReadonlySet<VendorPaymentStatus> = new Set([
  "PAID",
  "CANCELLED",
]);

export const REMINDER_EXCLUDED_STATUSES: ReadonlySet<VendorPaymentStatus> = new Set([
  "DRAFT",
  "PAID",
  "CANCELLED",
  "ON_HOLD",
]);

export function canTransitionPaymentStatus(
  from: VendorPaymentStatus,
  to: VendorPaymentStatus,
): boolean {
  return ALLOWED_PAYMENT_TRANSITIONS[from].includes(to);
}

export function assertValidPaymentTransition(
  from: VendorPaymentStatus,
  to: VendorPaymentStatus,
): void {
  if (!canTransitionPaymentStatus(from, to)) {
    throw new ConflictError(`Invalid payment status transition from ${from} to ${to}.`);
  }
}

export function assertValidInvoiceApprovalTransition(
  from: InvoiceApprovalStatus,
  to: InvoiceApprovalStatus,
): void {
  if (from === "APPROVED" && to !== "APPROVED") {
    throw new ConflictError("Approved invoices cannot be reverted to pending or rejected.");
  }
}

/** Normalizes business/vendor/invoice names for reliable duplicate detection. */
export function normalizeIdentifier(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

/**
 * Masks sensitive tax identifiers (GSTIN, PAN, EIN, TIN) so full values never appear
 * in ordinary logs, notifications, or list/summary API responses.
 */
export function maskTaxId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const last4 = trimmed.slice(-4);
  return `${"*".repeat(Math.max(4, trimmed.length - 4))}${last4}`;
}
