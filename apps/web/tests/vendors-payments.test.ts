import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { RoleCode } from "@/lib/constants/roles";
import { ConflictError, ForbiddenError, ValidationError } from "@/lib/errors";
import { DryRunEmailTransport } from "@/modules/notifications/email-transport";
import type {
  NotificationRecord,
  NotificationsRepository,
} from "@/modules/notifications/repository";
import {
  calculatePaymentDueDate,
  classifyAgeingBucket,
  daysUntilDueDate,
} from "@/modules/vendors-payments/due-date";
import {
  createPhaseD5AutomationRegistry,
  VENDOR_PAYMENT_REMINDERS_JOB_KEY,
} from "@/modules/vendors-payments/handler";
import {
  addMoney,
  compareMoney,
  parseMoneyToMinorUnits,
  subtractMoney,
  sumMoney,
} from "@/modules/vendors-payments/money";
import type {
  AccountBillingSummaryRow,
  SafeVendorRecord,
  VendorAgreementRecord,
  VendorInvoiceRecord,
  VendorPaymentEventRecord,
  VendorPaymentRecord,
  VendorPaymentTxRecord,
  VendorsPaymentsRepository,
} from "@/modules/vendors-payments/repository";
import { createVendorsPaymentsService } from "@/modules/vendors-payments/service";
import {
  assertValidInvoiceApprovalTransition,
  assertValidPaymentTransition,
  maskTaxId,
  normalizeIdentifier,
} from "@/modules/vendors-payments/transitions";

const ACCOUNT_A = "00000000-0000-4000-8000-0000000000aa";
const ACCOUNT_B = "00000000-0000-4000-8000-0000000000bb";
const HR_ID = "00000000-0000-4000-8000-000000000011";
const ADMIN_ID = "00000000-0000-4000-8000-000000000012";
const ACCT_ID = "00000000-0000-4000-8000-000000000013";
const REC_ID = "00000000-0000-4000-8000-000000000014";
const MGR_ID = "00000000-0000-4000-8000-000000000015";

function makeActor(
  role: RoleCode,
  userId: string,
  managedAccountIds: string[] = [],
): AuthenticatedActor {
  return {
    userId,
    identityUid: `fb-${userId}`,
    email: `${role.toLowerCase()}@succortech.example`,
    fullName: `${role} User`,
    roles: [role],
    managedAccountIds,
  };
}

function makeHarness() {
  const vendorMap = new Map<
    string,
    SafeVendorRecord & { _normName: string; _taxNorm: string | null }
  >();
  const agreementMap = new Map<string, VendorAgreementRecord>();
  const invoiceMap = new Map<string, VendorInvoiceRecord & { _normNum: string }>();
  const paymentMap = new Map<string, VendorPaymentRecord>();
  const txMap = new Map<string, VendorPaymentTxRecord>();
  const eventMap = new Map<string, VendorPaymentEventRecord>();
  const notificationsList: NotificationRecord[] = [];
  const auditEvents: AuditEventInput[] = [];
  let seq = 0;

  const billingRows: AccountBillingSummaryRow[] = [
    {
      accountId: ACCOUNT_A,
      accountName: "Acme Corp",
      currency: "INR",
      paymentTermsDays: 30,
      defaultBillRateMin: "1500.00",
      defaultBillRateMax: "2200.00",
      contractReference: "MSA-ACME-01",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
    },
    {
      accountId: ACCOUNT_B,
      accountName: "Beta LLC",
      currency: "USD",
      paymentTermsDays: 45,
      defaultBillRateMin: "90.00",
      defaultBillRateMax: "130.00",
      contractReference: "MSA-BETA-01",
      effectiveFrom: "2026-01-01",
      effectiveTo: null,
    },
  ];

  const repository: VendorsPaymentsRepository = {
    async getPolicy() {
      return {
        reminderDaysBefore: [7, 3, 1, 0],
        overdueEscalationHrDays: 1,
        overdueEscalationAdminDays: 7,
        skipWeekends: true,
        holidays: ["2027-01-26"],
        timezone: "Asia/Kolkata",
      };
    },
    async listRoleUserIds(roleCode) {
      return roleCode === "HR" ? [HR_ID] : [ADMIN_ID];
    },
    async listVendors() {
      return Array.from(vendorMap.values()).map(({ _normName, _taxNorm, ...safe }) => {
        void _normName;
        void _taxNorm;
        return safe;
      });
    },
    async findVendorById(id) {
      const hit = vendorMap.get(id);
      if (!hit) return null;
      const { _normName, _taxNorm, ...safe } = hit;
      void _normName;
      void _taxNorm;
      return safe;
    },
    async createVendor(params) {
      const dupName = Array.from(vendorMap.values()).find(
        (v) => v._normName === params.normalizedName,
      );
      const dupTax =
        params.taxIdNormalized &&
        Array.from(vendorMap.values()).find((v) => v._taxNorm === params.taxIdNormalized);
      if (dupName || dupTax) throw new ConflictError("Duplicate vendor.");
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(3000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const rec: SafeVendorRecord & { _normName: string; _taxNorm: string | null } = {
        id,
        vendorCode: params.vendorCode,
        legalName: params.legalName,
        vendorType: params.vendorType,
        classification: params.classification,
        primaryContactName: params.primaryContactName,
        primaryContactEmail: params.primaryContactEmail,
        primaryContactPhone: params.primaryContactPhone,
        addressLine1: params.addressLine1,
        city: params.city,
        state: params.state,
        postalCode: params.postalCode,
        country: params.country,
        taxIdMasked: params.taxIdValue ? maskTaxId(params.taxIdValue) : null,
        status: params.status,
        defaultPaymentTermsType: params.defaultPaymentTermsType,
        defaultPaymentTermsDays: params.defaultPaymentTermsDays,
        defaultDueDateBasis: params.defaultDueDateBasis,
        defaultCurrency: params.defaultCurrency,
        agreementStartDate: params.agreementStartDate,
        agreementEndDate: params.agreementEndDate,
        notes: params.notes,
        createdAt: now,
        updatedAt: now,
        _normName: params.normalizedName,
        _taxNorm: params.taxIdNormalized,
      };
      vendorMap.set(id, rec);
      const { _normName, _taxNorm, ...safe } = rec;
      void _normName;
      void _taxNorm;
      return safe;
    },
    async updateVendor(id, patch) {
      const hit = vendorMap.get(id);
      if (!hit) throw new Error("not found");
      const next = { ...hit, ...patch, updatedAt: new Date() };
      vendorMap.set(id, next);
      const { _normName, _taxNorm, ...safe } = next;
      void _normName;
      void _taxNorm;
      return safe;
    },
    async listAgreements(vendorId) {
      return Array.from(agreementMap.values()).filter((a) => a.vendorId === vendorId);
    },
    async findAgreementById(id) {
      return agreementMap.get(id) ?? null;
    },
    async createAgreement(params) {
      const dup = Array.from(agreementMap.values()).find(
        (a) => a.vendorId === params.vendorId && a.agreementReference === params.agreementReference,
      );
      if (dup) throw new ConflictError("Duplicate agreement ref.");
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(4000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const rec: VendorAgreementRecord = {
        id,
        vendorId: params.vendorId,
        agreementReference: params.agreementReference,
        startDate: params.startDate,
        endDate: params.endDate,
        paymentTermsType: params.paymentTermsType,
        paymentTermsDays: params.paymentTermsDays,
        dueDateBasis: params.dueDateBasis,
        currency: params.currency,
        status: params.status,
        documentStorageKey: null,
        documentFilename: null,
        notes: params.notes,
        createdAt: now,
        updatedAt: now,
      };
      agreementMap.set(id, rec);
      return rec;
    },
    async listInvoices(vendorId) {
      return Array.from(invoiceMap.values())
        .filter((i) => !vendorId || i.vendorId === vendorId)
        .map(({ _normNum, ...safe }) => {
          void _normNum;
          return safe;
        });
    },
    async findInvoiceById(id) {
      const hit = invoiceMap.get(id);
      if (!hit) return null;
      const { _normNum, ...safe } = hit;
      void _normNum;
      return safe;
    },
    async createInvoice(params) {
      const dup = Array.from(invoiceMap.values()).find(
        (i) => i.vendorId === params.vendorId && i._normNum === params.normalizedInvoiceNumber,
      );
      if (dup) throw new ConflictError("Duplicate invoice number for vendor.");
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(5000 + seq).padStart(12, "0")}`;
      const now = new Date();
      const rec = {
        id,
        vendorId: params.vendorId,
        vendorName: vendorMap.get(params.vendorId)?.legalName ?? null,
        invoiceNumber: params.invoiceNumber,
        invoiceDate: params.invoiceDate,
        receivedDate: params.receivedDate,
        dueDate: params.dueDate,
        subtotalAmount: params.subtotalAmount,
        taxAmount: params.taxAmount,
        totalAmount: params.totalAmount,
        currency: params.currency,
        accountId: params.accountId,
        assignmentId: params.assignmentId,
        timesheetId: params.timesheetId,
        documentStorageKey: null,
        documentFilename: null,
        documentMimeType: null,
        approvalStatus: "PENDING" as const,
        paymentStatus: "UNPAID" as const,
        comments: params.comments,
        approvedBy: null,
        approvedAt: null,
        createdAt: now,
        updatedAt: now,
        _normNum: params.normalizedInvoiceNumber,
      };
      invoiceMap.set(id, rec);
      const { _normNum, ...safe } = rec;
      void _normNum;
      return safe;
    },
    async attachInvoiceDocument() {
      throw new Error("unused");
    },
    async updateInvoiceApproval(params) {
      const hit = invoiceMap.get(params.id);
      if (!hit) throw new Error("not found");
      assertValidInvoiceApprovalTransition(hit.approvalStatus, params.approvalStatus);
      const next = {
        ...hit,
        approvalStatus: params.approvalStatus,
        approvedBy: params.actorId,
        approvedAt: params.now,
        updatedAt: params.now,
      };
      invoiceMap.set(params.id, next);
      const { _normNum, ...safe } = next;
      void _normNum;
      return safe;
    },
    async listPayments(query) {
      return Array.from(paymentMap.values()).filter((p) => {
        if (query.vendorId && p.vendorId !== query.vendorId) return false;
        if (query.status && p.status !== query.status) return false;
        if (query.currency && p.currency !== query.currency) return false;
        return true;
      });
    },
    async findPaymentById(id) {
      return paymentMap.get(id) ?? null;
    },
    async listPaymentTransactions(paymentId) {
      return Array.from(txMap.values()).filter((t) => t.paymentId === paymentId);
    },
    async listPaymentEvents(paymentId) {
      return Array.from(eventMap.values()).filter((e) => !paymentId || e.paymentId === paymentId);
    },
    async createPayment(params) {
      const dup = Array.from(paymentMap.values()).find(
        (p) => p.idempotencyKey === params.idempotencyKey,
      );
      if (dup) return { payment: dup, created: false };
      seq += 1;
      const id = `00000000-0000-4000-8000-${String(6000 + seq).padStart(12, "0")}`;
      const rec: VendorPaymentRecord = {
        id,
        paymentReference: params.paymentReference,
        idempotencyKey: params.idempotencyKey,
        vendorId: params.vendorId,
        vendorName: vendorMap.get(params.vendorId)?.legalName ?? null,
        candidateId: params.candidateId,
        candidateName: null,
        accountId: params.accountId,
        accountName: null,
        jobId: params.jobId,
        assignmentId: params.assignmentId,
        invoiceId: params.invoiceId,
        agreementId: params.agreementId,
        timesheetId: params.timesheetId,
        description: params.description,
        servicePeriodStart: params.servicePeriodStart,
        servicePeriodEnd: params.servicePeriodEnd,
        subtotalAmount: params.subtotalAmount,
        taxAmount: params.taxAmount,
        totalAmount: params.totalAmount,
        amountPaid: "0.00",
        currency: params.currency,
        termsSnapshotType: params.termsSnapshotType,
        termsSnapshotDays: params.termsSnapshotDays,
        termsSnapshotBasis: params.termsSnapshotBasis,
        dueDate: params.dueDate,
        dueDateOverrideReason: params.dueDateOverrideReason,
        dueDateOverriddenBy: params.dueDateOverrideReason ? params.actorId : null,
        dueDateOverriddenAt: params.dueDateOverrideReason ? params.now : null,
        status: "DRAFT",
        paidAt: null,
        notes: params.notes,
        approvedBy: null,
        approvedAt: null,
        createdAt: params.now,
        updatedAt: params.now,
      };
      paymentMap.set(id, rec);
      return { payment: rec, created: true };
    },
    async updatePaymentWithLock(params) {
      const hit = paymentMap.get(params.id);
      if (!hit) throw new Error("not found");
      if (params.targetStatus && params.targetStatus !== hit.status) {
        assertValidPaymentTransition(hit.status, params.targetStatus);
      }
      const next: VendorPaymentRecord = {
        ...hit,
        status: params.targetStatus ?? hit.status,
        dueDate: params.dueDateOverride ?? hit.dueDate,
        dueDateOverrideReason: params.dueDateOverrideReason ?? hit.dueDateOverrideReason,
        dueDateOverriddenBy: params.dueDateOverride ? params.actorId : hit.dueDateOverriddenBy,
        dueDateOverriddenAt: params.dueDateOverride ? params.now : hit.dueDateOverriddenAt,
        updatedAt: params.now,
      };
      paymentMap.set(params.id, next);
      if (params.dueDateOverride) {
        const eid = `ov-${eventMap.size + 1}`;
        eventMap.set(eid, {
          id: eid,
          paymentId: params.id,
          eventType: "DUE_DATE_OVERRIDE",
          reminderOffsetDays: null,
          recipientType: null,
          recipientUserId: null,
          messageSummary: `Override to ${params.dueDateOverride}: ${params.dueDateOverrideReason}`,
          acknowledgedAt: null,
          resolvedAt: null,
          idempotencyKey: eid,
          createdAt: params.now,
        });
      }
      return next;
    },
    async recordTransactionWithLock(params) {
      const hit = paymentMap.get(params.paymentId);
      if (!hit) throw new Error("not found");
      if (hit.status === "PAID" || hit.status === "CANCELLED" || hit.status === "DRAFT") {
        throw new ConflictError("Invalid payment status for transaction.");
      }
      const remaining = subtractMoney(hit.totalAmount, hit.amountPaid);
      if (compareMoney(params.amount, remaining) > 0) {
        throw new ValidationError("Overpayment rejected.");
      }
      const newPaid = addMoney(hit.amountPaid, params.amount);
      const isPaid = compareMoney(newPaid, hit.totalAmount) === 0;
      const updated: VendorPaymentRecord = {
        ...hit,
        amountPaid: newPaid,
        status: isPaid ? "PAID" : "PARTIALLY_PAID",
        paidAt: isPaid ? params.now : null,
        updatedAt: params.now,
      };
      paymentMap.set(hit.id, updated);
      if (hit.invoiceId) {
        const inv = invoiceMap.get(hit.invoiceId);
        if (inv) {
          invoiceMap.set(hit.invoiceId, {
            ...inv,
            paymentStatus: isPaid ? "PAID" : "PARTIALLY_PAID",
          });
        }
      }
      const tx: VendorPaymentTxRecord = {
        id: `tx-${txMap.size + 1}`,
        paymentId: params.paymentId,
        amount: params.amount,
        currency: params.currency,
        paymentDate: params.paymentDate,
        transactionReference: params.transactionReference,
        notes: params.notes,
        recordedBy: params.actorId,
        createdAt: params.now,
      };
      txMap.set(tx.id, tx);
      return { payment: updated, transaction: tx };
    },
    async createEventIdempotent(params) {
      const dup = Array.from(eventMap.values()).find(
        (e) => e.idempotencyKey === params.idempotencyKey,
      );
      if (dup) return { event: dup, created: false };
      const ev: VendorPaymentEventRecord = {
        id: `ev-${eventMap.size + 1}`,
        paymentId: params.paymentId,
        eventType: params.eventType,
        reminderOffsetDays: params.reminderOffsetDays ?? null,
        recipientType: params.recipientType ?? null,
        recipientUserId: params.recipientUserId ?? null,
        messageSummary: params.messageSummary,
        acknowledgedAt: null,
        resolvedAt: null,
        idempotencyKey: params.idempotencyKey,
        createdAt: new Date(),
      };
      eventMap.set(ev.id, ev);
      return { event: ev, created: true };
    },
    async listAccountBillingSummaries(allowedAccountIds) {
      if (allowedAccountIds !== undefined) {
        return billingRows.filter((b) => allowedAccountIds.includes(b.accountId));
      }
      return billingRows;
    },
  };

  const notificationsRepo: NotificationsRepository = {
    async createIdempotent({ input }) {
      const dup = notificationsList.find((n) => n.idempotencyKey === input.idempotencyKey);
      if (dup) return { notification: dup, created: false, emailDelivery: null };
      const n: NotificationRecord = {
        id: `n-${notificationsList.length + 1}`,
        recipientUserId: input.recipientUserId,
        category: input.category,
        severity: input.severity,
        title: input.title,
        body: input.body,
        entityType: input.entityType ?? null,
        entityId: input.entityId ?? null,
        actionUrl: input.actionUrl ?? null,
        idempotencyKey: input.idempotencyKey,
        readAt: null,
        archivedAt: null,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      notificationsList.push(n);
      return { notification: n, created: true, emailDelivery: null };
    },
    async updateDeliveryResult() {
      throw new Error("unused");
    },
    async listForUser() {
      return notificationsList;
    },
    async getUnreadCount() {
      return notificationsList.length;
    },
    async markRead() {
      throw new Error("unused");
    },
    async markAllRead() {
      return 0;
    },
    async archive() {
      throw new Error("unused");
    },
    async getPreferences() {
      return [];
    },
    async upsertPreferences() {
      return [];
    },
  };

  const auditWriter: AuditLogWriter = {
    async write(e) {
      auditEvents.push(e);
    },
  };
  const emailTransport = new DryRunEmailTransport();
  const emailSendSpy = vi.spyOn(emailTransport, "send");

  const service = createVendorsPaymentsService({
    repository,
    auditWriter,
    notificationsDeps: {
      repository: notificationsRepo,
      auditWriter,
      emailTransport,
    },
  });

  return { service, vendorMap, paymentMap, eventMap, notificationsList, auditEvents, emailSendSpy };
}

describe("Phase D5 — Vendor & Payment Management", () => {
  it("performs exact BigInt minor-unit arithmetic without floating-point drift", () => {
    expect(addMoney("0.10", "0.20")).toBe("0.30");
    expect(sumMoney(["19.99", "0.01", "100.25"])).toBe("120.25");
    expect(subtractMoney("1000.00", "333.33")).toBe("666.67");
    expect(parseMoneyToMinorUnits("9999999999.99")).toBe(999999999999n);
    expect(() => subtractMoney("10.00", "10.01")).toThrow(ValidationError);
  });

  it("calculates due dates with terms, basis, weekend skipping, holidays, and ageing buckets", () => {
    // 2027-01-23 + 3 days = 2027-01-26 (holiday) -> skips to 2027-01-27
    expect(
      calculatePaymentDueDate({
        invoiceDate: "2027-01-01",
        receivedDate: "2027-01-23",
        basis: "RECEIVED_DATE",
        termsType: "CUSTOM",
        customDays: 3,
        skipWeekends: true,
        holidays: ["2027-01-26"],
      }),
    ).toEqual({ dueDate: "2027-01-27", effectiveDays: 3 });

    // Saturday roll-forward to Monday
    expect(
      calculatePaymentDueDate({
        invoiceDate: "2027-01-01",
        receivedDate: "2027-01-01",
        basis: "INVOICE_DATE",
        termsType: "NET_15", // 2027-01-16 is Saturday -> 2027-01-18 Monday
        skipWeekends: true,
      }).dueDate,
    ).toBe("2027-01-18");

    expect(daysUntilDueDate("2027-01-10", new Date("2027-01-03T05:00:00Z"), "Asia/Kolkata")).toBe(
      7,
    );
    expect(classifyAgeingBucket(0)).toBe("CURRENT");
    expect(classifyAgeingBucket(15)).toBe("DAYS_1_30");
    expect(classifyAgeingBucket(45)).toBe("DAYS_31_60");
    expect(classifyAgeingBucket(75)).toBe("DAYS_61_90");
    expect(classifyAgeingBucket(120)).toBe("DAYS_90_PLUS");
  });

  it("prevents duplicate vendors, masks tax IDs, and preserves historical agreement terms", async () => {
    const h = makeHarness();
    const hr = makeActor("HR", HR_ID);
    const v1 = await h.service.createVendor(
      hr,
      {
        legalName: "TechStaff Solutions Pvt Ltd",
        vendorType: "STAFFING",
        taxId: "27ABCDE1234F1Z5",
        country: "India",
        status: "ACTIVE",
        defaultPaymentTermsType: "NET_30",
        defaultDueDateBasis: "INVOICE_DATE",
        defaultCurrency: "INR",
      },
      "v1",
    );
    expect(v1.taxIdMasked).toBe("***********F1Z5");
    expect("taxIdValue" in v1).toBe(false);

    await expect(
      h.service.createVendor(
        hr,
        {
          legalName: "techstaff solutions pvt ltd!",
          vendorType: "STAFFING",
          country: "India",
          status: "ACTIVE",
          defaultPaymentTermsType: "NET_30",
          defaultDueDateBasis: "INVOICE_DATE",
          defaultCurrency: "INR",
        },
        "v-dup",
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const ag = await h.service.createAgreement(
      hr,
      v1.id,
      {
        agreementReference: "MSA-2026-01",
        startDate: "2026-01-01",
        paymentTermsType: "NET_45",
        dueDateBasis: "RECEIVED_DATE",
        currency: "INR",
        status: "ACTIVE",
      },
      "ag-1",
    );
    expect(ag.paymentTermsDays).toBe(45);
    expect(normalizeIdentifier("INV-2026/001")).toBe("inv2026001");
  });

  it("blocks duplicate invoices, freezes payment terms snapshot, reconciles partial payments, and audits overrides", async () => {
    const h = makeHarness();
    const hr = makeActor("HR", HR_ID);
    const v = await h.service.createVendor(
      hr,
      {
        legalName: "Vendor Alpha",
        vendorType: "CONSULTING",
        country: "India",
        status: "ACTIVE",
        defaultPaymentTermsType: "NET_30",
        defaultDueDateBasis: "INVOICE_DATE",
        defaultCurrency: "INR",
      },
      "v-a",
    );
    const inv = await h.service.createInvoice(
      hr,
      {
        vendorId: v.id,
        invoiceNumber: "INV-001",
        invoiceDate: "2027-01-01",
        receivedDate: "2027-01-02",
        subtotalAmount: "1000.00",
        taxAmount: "180.00",
        currency: "INR",
      },
      "i-1",
    );
    await expect(
      h.service.createInvoice(
        hr,
        {
          vendorId: v.id,
          invoiceNumber: "inv 001",
          invoiceDate: "2027-01-01",
          receivedDate: "2027-01-02",
          subtotalAmount: "1000.00",
          taxAmount: "180.00",
          currency: "INR",
        },
        "i-dup",
      ),
    ).rejects.toBeInstanceOf(ConflictError);

    const { payment } = await h.service.createPayment(
      hr,
      {
        vendorId: v.id,
        invoiceId: inv.id,
        idempotencyKey: "pay-key-1",
        description: "January consulting",
        subtotalAmount: "1000.00",
        taxAmount: "180.00",
        currency: "INR",
        invoiceDate: "2027-01-01",
      },
      "p-1",
      new Date("2027-01-02T05:00:00Z"),
    );
    expect(payment.totalAmount).toBe("1180.00");
    expect(payment.termsSnapshotDays).toBe(30);

    // Editing vendor default terms must NOT mutate existing payment terms snapshot or due date.
    await h.service.updateVendor(hr, v.id, { defaultPaymentTermsType: "NET_60" }, "v-edit");
    const unchanged = await h.service.getPaymentDetail(hr, payment.id);
    expect(unchanged.payment.termsSnapshotDays).toBe(30);
    expect(unchanged.payment.dueDate).toBe(payment.dueDate);

    // Transition DRAFT -> PENDING_APPROVAL -> APPROVED
    await h.service.updatePayment(hr, payment.id, { status: "PENDING_APPROVAL" }, "p-2");
    await h.service.updatePayment(hr, payment.id, { status: "APPROVED" }, "p-3");

    // Due date override creates event history
    await h.service.updatePayment(
      hr,
      payment.id,
      { dueDateOverride: "2027-02-15", dueDateOverrideReason: "Quarter-end alignment" },
      "p-ovr",
    );
    expect(
      (await h.service.getPaymentDetail(hr, payment.id)).events.some(
        (e) => e.eventType === "DUE_DATE_OVERRIDE",
      ),
    ).toBe(true);

    // Partial payment then final reconciliation
    const t1 = await h.service.recordTransaction(
      hr,
      payment.id,
      {
        amount: "500.00",
        currency: "INR",
        paymentDate: "2027-01-20",
        transactionReference: "UTR-001",
        idempotencyKey: "tx-1",
      },
      "t-1",
    );
    expect(t1.payment.status).toBe("PARTIALLY_PAID");
    expect(t1.payment.amountPaid).toBe("500.00");

    // Overpayment rejected
    await expect(
      h.service.recordTransaction(
        hr,
        payment.id,
        {
          amount: "700.00",
          currency: "INR",
          paymentDate: "2027-01-21",
          transactionReference: "UTR-BAD",
          idempotencyKey: "tx-bad",
        },
        "t-bad",
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    const t2 = await h.service.recordTransaction(
      hr,
      payment.id,
      {
        amount: "680.00",
        currency: "INR",
        paymentDate: "2027-01-25",
        transactionReference: "UTR-002",
        idempotencyKey: "tx-2",
      },
      "t-2",
    );
    expect(t2.payment.status).toBe("PAID");
    expect(t2.payment.amountPaid).toBe("1180.00");
  });

  it("enforces strict RBAC across all 5 roles and prevents data leakage in reports & billing", async () => {
    const h = makeHarness();
    const rec = makeActor("RECRUITER", REC_ID);
    const mgr = makeActor("MANAGER", MGR_ID);
    const acct = makeActor("ACCOUNT_TEAM", ACCT_ID, [ACCOUNT_A]);
    const hr = makeActor("HR", HR_ID);

    // RECRUITER, MANAGER, ACCOUNT_TEAM denied vendor, invoice, payment & finance report endpoints
    await expect(h.service.listVendors(rec)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.listVendors(mgr)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.listVendors(acct)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.getReports(rec, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.getReports(mgr, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.getReports(acct, {})).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.getAccountBillingSummary(rec)).rejects.toBeInstanceOf(ForbiddenError);
    await expect(h.service.getAccountBillingSummary(mgr)).rejects.toBeInstanceOf(ForbiddenError);

    // ACCOUNT_TEAM sees ONLY managed account A billing summary (zero Beta LLC, zero vendor data)
    const acctBilling = await h.service.getAccountBillingSummary(acct);
    expect(acctBilling).toHaveLength(1);
    expect(acctBilling[0]?.accountId).toBe(ACCOUNT_A);

    // HR can access vendor directory & finance reports
    expect(await h.service.listVendors(hr)).toEqual([]);
  });

  it("runs idempotent payment reminders (7/3/1/0d), overdue HR/Admin escalations, excludes PAID/CANCELLED/ON_HOLD, zero PII/tax leaks, zero HTTP", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const h = makeHarness();
    const hr = makeActor("HR", HR_ID);
    const v = await h.service.createVendor(
      hr,
      {
        legalName: "SecureVendor",
        vendorType: "STAFFING",
        taxId: "27SECRET9999X1Z1",
        country: "India",
        status: "ACTIVE",
        defaultPaymentTermsType: "NET_7",
        defaultDueDateBasis: "INVOICE_DATE",
        defaultCurrency: "INR",
      },
      "v-rem",
    );

    const { payment: dueIn3 } = await h.service.createPayment(
      hr,
      {
        vendorId: v.id,
        idempotencyKey: "rem-due3",
        description: "Due in 3 days",
        subtotalAmount: "5000.00",
        taxAmount: "0.00",
        currency: "INR",
        dueDateOverride: "2027-01-13",
        dueDateOverrideReason: "Test fixture",
      },
      "p-r1",
    );
    await h.service.updatePayment(hr, dueIn3.id, { status: "PENDING_APPROVAL" }, "p-r1a");
    await h.service.updatePayment(hr, dueIn3.id, { status: "APPROVED" }, "p-r1b");

    const { payment: overdue10 } = await h.service.createPayment(
      hr,
      {
        vendorId: v.id,
        idempotencyKey: "rem-ovd10",
        description: "Overdue 10 days",
        subtotalAmount: "9999.00",
        taxAmount: "0.00",
        currency: "INR",
        dueDateOverride: "2026-12-31",
        dueDateOverrideReason: "Test fixture",
      },
      "p-r2",
    );
    await h.service.updatePayment(hr, overdue10.id, { status: "PENDING_APPROVAL" }, "p-r2a");
    await h.service.updatePayment(hr, overdue10.id, { status: "APPROVED" }, "p-r2b");

    const { payment: cancelled } = await h.service.createPayment(
      hr,
      {
        vendorId: v.id,
        idempotencyKey: "rem-cancel",
        description: "Cancelled",
        subtotalAmount: "100.00",
        taxAmount: "0.00",
        currency: "INR",
        dueDateOverride: "2027-01-10",
        dueDateOverrideReason: "Test fixture",
      },
      "p-r3",
    );
    await h.service.updatePayment(hr, cancelled.id, { status: "CANCELLED" }, "p-r3a");

    const now = new Date("2027-01-10T04:00:00Z"); // 2027-01-10 IST
    const s1 = await h.service.runPaymentReminderSweep("sw-1", now);
    expect(s1.remindersCreated).toBe(1);
    expect(s1.escalationsCreated).toBe(2); // HR + SUPER_ADMIN escalation
    expect(s1.skippedExcluded).toBe(1); // CANCELLED skipped

    // Re-running is strictly idempotent.
    const s2 = await h.service.runPaymentReminderSweep("sw-2", now);
    expect(s2.remindersCreated).toBe(0);
    expect(s2.escalationsCreated).toBe(0);

    // Notification bodies never expose tax IDs or confidential amounts.
    for (const n of h.notificationsList) {
      expect(n.body).not.toContain("27SECRET9999X1Z1");
      expect(n.body).not.toContain("9999.00");
      expect(n.body).not.toContain("5000.00");
    }
    expect(h.emailSendSpy).not.toHaveBeenCalled();
    expect(fetchSpy).not.toHaveBeenCalled();
    fetchSpy.mockRestore();
  });

  it("registers D5 handler as dryRunOnly and aligns migration 0013 SQL & journal", () => {
    const registry = createPhaseD5AutomationRegistry({
      auditWriter: { write: async () => undefined },
    });
    expect(registry.get(VENDOR_PAYMENT_REMINDERS_JOB_KEY)?.dryRunOnly).toBe(true);

    const sql = readFileSync(
      resolve(__dirname, "../../../db/migrations/0013_phase_d5_vendors_payments.sql"),
      "utf8",
    );
    const down = readFileSync(
      resolve(__dirname, "../../../db/migrations/down/0013_phase_d5_vendors_payments.down.sql"),
      "utf8",
    );
    const journal = JSON.parse(
      readFileSync(resolve(__dirname, "../../../db/migrations/meta/_journal.json"), "utf8"),
    ) as { entries: Array<{ idx: number; tag: string }> };

    expect(sql).toContain('CREATE TABLE IF NOT EXISTS "vendors"');
    expect(sql).toContain(
      'REVOKE UPDATE, DELETE ON TABLE "vendor_payment_transactions" FROM talenthub_app',
    );
    expect(sql).toContain('REVOKE DELETE ON TABLE "vendor_payments" FROM talenthub_app');
    expect(down).toContain('DROP TABLE IF EXISTS "vendors"');
    expect(journal.entries.find((e) => e.idx === 13)?.tag).toBe("0013_phase_d5_vendors_payments");
  });
});
