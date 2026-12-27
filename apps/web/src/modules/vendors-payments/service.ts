import "server-only";

import { randomUUID } from "node:crypto";
import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ForbiddenError, NotFoundError, ValidationError } from "@/lib/errors";
import {
  createNotificationsService,
  type NotificationsServiceDeps,
} from "@/modules/notifications/service";
import {
  type AgeingBucket,
  calculatePaymentDueDate,
  classifyAgeingBucket,
  daysUntilDueDate,
  resolvePaymentTermDays,
} from "@/modules/vendors-payments/due-date";
import {
  addMoney,
  formatMinorUnits,
  parseMoneyToMinorUnits,
  subtractMoney,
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
import type {
  CreateAgreementInput,
  CreateInvoiceInput,
  CreatePaymentInput,
  CreateVendorInput,
  PaymentReportsQuery,
  RecordPaymentTransactionInput,
  UpdateInvoiceApprovalInput,
  UpdatePaymentInput,
  UpdateVendorInput,
} from "@/modules/vendors-payments/schemas";
import {
  normalizeIdentifier,
  REMINDER_EXCLUDED_STATUSES,
} from "@/modules/vendors-payments/transitions";

export interface VendorsPaymentsServiceDeps {
  repository: VendorsPaymentsRepository;
  auditWriter: AuditLogWriter;
  notificationsDeps?: NotificationsServiceDeps;
}

export interface PaymentReportSummary {
  currencyTotals: Array<{
    currency: string;
    totalApprovedObligations: string;
    totalPaid: string;
    totalOutstanding: string;
    totalOverdue: string;
    upcomingDueCount: number;
    overdueCount: number;
  }>;
  ageingCounts: Record<AgeingBucket, number>;
  paymentsAwaitingApproval: number;
  completedPayments: number;
  rows: VendorPaymentRecord[];
}

/**
 * Phase D5 Vendor & Payment Management Service.
 *
 * - Strictly enforces HR / SUPER_ADMIN authorization for vendor, invoice & payment APIs.
 * - ACCOUNT_TEAM can access ONLY managed-account client-facing billing summaries.
 * - RECRUITER & MANAGER receive 403 Forbidden across all financial endpoints.
 * - Decimal-safe BigInt minor-unit arithmetic for every calculation.
 * - Tax IDs never appear in logs, notifications, or ordinary API responses.
 * - Zero real bank transfers; DRY_RUN notifications only (`sendEmail: false`).
 */
export function createVendorsPaymentsService(deps: VendorsPaymentsServiceDeps) {
  function assertFinanceRead(actor: AuthenticatedActor) {
    assertAuthorized(actor, "finance:read");
  }
  function assertFinanceWrite(actor: AuthenticatedActor) {
    assertAuthorized(actor, "finance:write");
  }
  function assertFinanceApprove(actor: AuthenticatedActor) {
    assertAuthorized(actor, "finance:approve");
  }

  async function notifyFinanceUsers(params: {
    userIds: string[];
    paymentId: string;
    title: string;
    body: string;
    severity: "INFO" | "ACTION_REQUIRED" | "WARNING" | "URGENT";
    idempotencyPrefix: string;
    requestId: string;
  }) {
    if (!deps.notificationsDeps) return;
    const notif = createNotificationsService(deps.notificationsDeps);
    for (const userId of Array.from(new Set(params.userIds.filter(Boolean)))) {
      try {
        await notif.createNotification(
          {
            recipientUserId: userId,
            category: "VENDOR_PAYMENT",
            severity: params.severity,
            title: params.title,
            body: params.body,
            entityType: "vendor_payment",
            entityId: params.paymentId,
            actionUrl: "/payments",
            idempotencyKey: `${params.idempotencyPrefix}:${userId}`,
            sendEmail: false,
          },
          { requestId: params.requestId },
        );
      } catch {
        // Optional notification delivery must never corrupt financial writes.
      }
    }
  }

  return {
    // ── Vendors & Agreements ──────────────────────────────────────────────
    async listVendors(actor: AuthenticatedActor, search?: string): Promise<SafeVendorRecord[]> {
      assertFinanceRead(actor);
      return deps.repository.listVendors(search);
    },

    async getVendorDetail(
      actor: AuthenticatedActor,
      id: string,
    ): Promise<{
      vendor: SafeVendorRecord;
      agreements: VendorAgreementRecord[];
      invoices: VendorInvoiceRecord[];
    }> {
      assertFinanceRead(actor);
      const vendor = await deps.repository.findVendorById(id);
      if (!vendor) throw new NotFoundError("Vendor not found.");
      const [agreements, invoices] = await Promise.all([
        deps.repository.listAgreements(id),
        deps.repository.listInvoices(id),
      ]);
      return { vendor, agreements, invoices };
    },

    async createVendor(
      actor: AuthenticatedActor,
      input: CreateVendorInput,
      requestId: string,
    ): Promise<SafeVendorRecord> {
      assertFinanceWrite(actor);
      const termDays = resolvePaymentTermDays(
        input.defaultPaymentTermsType,
        input.defaultPaymentTermsDays,
      );
      const taxRaw = input.taxId?.trim() || null;
      const created = await deps.repository.createVendor({
        vendorCode: `VND-${randomUUID().slice(0, 8).toUpperCase()}`,
        legalName: input.legalName,
        normalizedName: normalizeIdentifier(input.legalName),
        vendorType: input.vendorType,
        classification: input.classification ?? null,
        primaryContactName: input.primaryContactName ?? null,
        primaryContactEmail: input.primaryContactEmail ?? null,
        primaryContactPhone: input.primaryContactPhone ?? null,
        addressLine1: input.addressLine1 ?? null,
        city: input.city ?? null,
        state: input.state ?? null,
        postalCode: input.postalCode ?? null,
        country: input.country,
        taxIdValue: taxRaw,
        taxIdNormalized: taxRaw ? normalizeIdentifier(taxRaw) : null,
        taxIdLast4: taxRaw ? taxRaw.slice(-4) : null,
        status: input.status,
        defaultPaymentTermsType: input.defaultPaymentTermsType,
        defaultPaymentTermsDays: termDays,
        defaultDueDateBasis: input.defaultDueDateBasis,
        defaultCurrency: input.defaultCurrency,
        agreementStartDate: input.agreementStartDate ?? null,
        agreementEndDate: input.agreementEndDate ?? null,
        notes: input.notes ?? null,
        actorId: actor.userId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "VENDOR_CREATED",
        entityType: "vendor",
        entityId: created.id,
        requestId,
        changes: { vendorCode: created.vendorCode, status: created.status },
      });
      return created;
    },

    async updateVendor(
      actor: AuthenticatedActor,
      id: string,
      input: UpdateVendorInput,
      requestId: string,
    ): Promise<SafeVendorRecord> {
      assertFinanceWrite(actor);
      const patch: Parameters<VendorsPaymentsRepository["updateVendor"]>[1] = {
        updatedBy: actor.userId,
      };
      if (input.legalName) {
        patch.legalName = input.legalName;
        patch.normalizedName = normalizeIdentifier(input.legalName);
      }
      if (input.vendorType) patch.vendorType = input.vendorType;
      if (input.classification !== undefined) patch.classification = input.classification;
      if (input.primaryContactName !== undefined)
        patch.primaryContactName = input.primaryContactName;
      if (input.primaryContactEmail !== undefined)
        patch.primaryContactEmail = input.primaryContactEmail;
      if (input.primaryContactPhone !== undefined)
        patch.primaryContactPhone = input.primaryContactPhone;
      if (input.status) patch.status = input.status;
      if (input.defaultPaymentTermsType) {
        patch.defaultPaymentTermsType = input.defaultPaymentTermsType;
        patch.defaultPaymentTermsDays = resolvePaymentTermDays(
          input.defaultPaymentTermsType,
          input.defaultPaymentTermsDays,
        );
      }
      if (input.defaultDueDateBasis) patch.defaultDueDateBasis = input.defaultDueDateBasis;
      if (input.defaultCurrency) patch.defaultCurrency = input.defaultCurrency;
      if (input.notes !== undefined) patch.notes = input.notes;

      const updated = await deps.repository.updateVendor(id, patch);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "VENDOR_UPDATED",
        entityType: "vendor",
        entityId: id,
        requestId,
        changes: { updatedFields: Object.keys(input) },
      });
      return updated;
    },

    async createAgreement(
      actor: AuthenticatedActor,
      vendorId: string,
      input: CreateAgreementInput,
      requestId: string,
    ): Promise<VendorAgreementRecord> {
      assertFinanceWrite(actor);
      const vendor = await deps.repository.findVendorById(vendorId);
      if (!vendor) throw new NotFoundError("Vendor not found.");
      const days = resolvePaymentTermDays(input.paymentTermsType, input.paymentTermsDays);
      const created = await deps.repository.createAgreement({
        vendorId,
        agreementReference: input.agreementReference,
        startDate: input.startDate,
        endDate: input.endDate ?? null,
        paymentTermsType: input.paymentTermsType,
        paymentTermsDays: days,
        dueDateBasis: input.dueDateBasis,
        currency: input.currency,
        status: input.status,
        notes: input.notes ?? null,
        actorId: actor.userId,
      });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "VENDOR_AGREEMENT_CREATED",
        entityType: "vendor_agreement",
        entityId: created.id,
        requestId,
        changes: { vendorId, agreementReference: created.agreementReference },
      });
      return created;
    },

    // ── Invoices ──────────────────────────────────────────────────────────
    async listInvoices(
      actor: AuthenticatedActor,
      vendorId?: string,
    ): Promise<VendorInvoiceRecord[]> {
      assertFinanceRead(actor);
      return deps.repository.listInvoices(vendorId);
    },

    async createInvoice(
      actor: AuthenticatedActor,
      input: CreateInvoiceInput,
      requestId: string,
    ): Promise<VendorInvoiceRecord> {
      assertFinanceWrite(actor);
      const vendor = await deps.repository.findVendorById(input.vendorId);
      if (!vendor) throw new NotFoundError("Vendor not found.");
      const policy = await deps.repository.getPolicy();
      const totalAmount = addMoney(input.subtotalAmount, input.taxAmount);
      const dueDate =
        input.dueDateOverride ??
        calculatePaymentDueDate({
          invoiceDate: input.invoiceDate,
          receivedDate: input.receivedDate,
          basis: vendor.defaultDueDateBasis,
          termsType: vendor.defaultPaymentTermsType,
          customDays: vendor.defaultPaymentTermsDays,
          skipWeekends: policy.skipWeekends,
          holidays: policy.holidays,
        }).dueDate;

      const created = await deps.repository.createInvoice({
        vendorId: input.vendorId,
        invoiceNumber: input.invoiceNumber,
        normalizedInvoiceNumber: normalizeIdentifier(input.invoiceNumber),
        invoiceDate: input.invoiceDate,
        receivedDate: input.receivedDate,
        dueDate,
        subtotalAmount: input.subtotalAmount,
        taxAmount: input.taxAmount,
        totalAmount,
        currency: input.currency,
        accountId: input.accountId ?? null,
        assignmentId: input.assignmentId ?? null,
        timesheetId: input.timesheetId ?? null,
        comments: input.comments ?? null,
        actorId: actor.userId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "VENDOR_INVOICE_CREATED",
        entityType: "vendor_invoice",
        entityId: created.id,
        requestId,
        changes: { vendorId: input.vendorId, invoiceNumber: created.invoiceNumber },
      });
      return created;
    },

    async updateInvoiceApproval(
      actor: AuthenticatedActor,
      id: string,
      input: UpdateInvoiceApprovalInput,
      requestId: string,
    ): Promise<VendorInvoiceRecord> {
      assertFinanceApprove(actor);
      const updated = await deps.repository.updateInvoiceApproval({
        id,
        approvalStatus: input.approvalStatus,
        comments: input.comments ?? null,
        actorId: actor.userId,
        now: new Date(),
      });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: `VENDOR_INVOICE_${input.approvalStatus}`,
        entityType: "vendor_invoice",
        entityId: id,
        requestId,
        changes: { approvalStatus: input.approvalStatus },
      });
      return updated;
    },

    // ── Payments & Partial Reconciliation ─────────────────────────────────
    async listPayments(
      actor: AuthenticatedActor,
      query: PaymentReportsQuery,
    ): Promise<VendorPaymentRecord[]> {
      assertFinanceRead(actor);
      return deps.repository.listPayments(query);
    },

    async getPaymentDetail(
      actor: AuthenticatedActor,
      id: string,
    ): Promise<{
      payment: VendorPaymentRecord;
      transactions: VendorPaymentTxRecord[];
      events: VendorPaymentEventRecord[];
    }> {
      assertFinanceRead(actor);
      const payment = await deps.repository.findPaymentById(id);
      if (!payment) throw new NotFoundError("Payment obligation not found.");
      const [transactions, events] = await Promise.all([
        deps.repository.listPaymentTransactions(id),
        deps.repository.listPaymentEvents(id),
      ]);
      return { payment, transactions, events };
    },

    async createPayment(
      actor: AuthenticatedActor,
      input: CreatePaymentInput,
      requestId: string,
      now = new Date(),
    ): Promise<{ payment: VendorPaymentRecord; created: boolean }> {
      assertFinanceWrite(actor);
      const vendor = await deps.repository.findVendorById(input.vendorId);
      if (!vendor) throw new NotFoundError("Vendor not found.");
      const agreement = input.agreementId
        ? await deps.repository.findAgreementById(input.agreementId)
        : null;
      if (agreement && agreement.vendorId !== vendor.id) {
        throw new ValidationError("Agreement does not belong to the specified vendor.");
      }
      const invoice = input.invoiceId
        ? await deps.repository.findInvoiceById(input.invoiceId)
        : null;
      if (invoice && invoice.vendorId !== vendor.id) {
        throw new ValidationError("Invoice does not belong to the specified vendor.");
      }

      const policy = await deps.repository.getPolicy();
      const termsType =
        input.termsTypeOverride ?? agreement?.paymentTermsType ?? vendor.defaultPaymentTermsType;
      const customDays =
        input.termsDaysOverride ?? agreement?.paymentTermsDays ?? vendor.defaultPaymentTermsDays;
      const basis =
        input.dueDateBasisOverride ?? agreement?.dueDateBasis ?? vendor.defaultDueDateBasis;

      const todayIso = now.toISOString().slice(0, 10);
      const invoiceDate = input.invoiceDate ?? invoice?.invoiceDate ?? todayIso;
      const receivedDate = input.receivedDate ?? invoice?.receivedDate ?? todayIso;

      const calc = calculatePaymentDueDate({
        invoiceDate,
        receivedDate,
        basis,
        termsType,
        customDays,
        skipWeekends: policy.skipWeekends,
        holidays: policy.holidays,
      });

      const dueDate = input.dueDateOverride ?? calc.dueDate;
      if (input.dueDateOverride && !input.dueDateOverrideReason) {
        throw new ValidationError("dueDateOverrideReason is required when overriding due date.");
      }

      const totalAmount = addMoney(input.subtotalAmount, input.taxAmount);
      const res = await deps.repository.createPayment({
        paymentReference: `PAY-${randomUUID().slice(0, 8).toUpperCase()}`,
        idempotencyKey: input.idempotencyKey,
        vendorId: input.vendorId,
        candidateId: input.candidateId ?? null,
        accountId: input.accountId ?? invoice?.accountId ?? null,
        jobId: input.jobId ?? null,
        assignmentId: input.assignmentId ?? invoice?.assignmentId ?? null,
        invoiceId: input.invoiceId ?? null,
        agreementId: input.agreementId ?? null,
        timesheetId: input.timesheetId ?? invoice?.timesheetId ?? null,
        description: input.description,
        servicePeriodStart: input.servicePeriodStart ?? null,
        servicePeriodEnd: input.servicePeriodEnd ?? null,
        subtotalAmount: input.subtotalAmount,
        taxAmount: input.taxAmount,
        totalAmount,
        currency: input.currency,
        termsSnapshotType: termsType,
        termsSnapshotDays: calc.effectiveDays,
        termsSnapshotBasis: basis,
        dueDate,
        dueDateOverrideReason: input.dueDateOverride ? (input.dueDateOverrideReason ?? null) : null,
        notes: input.notes ?? null,
        actorId: actor.userId,
        now,
      });

      if (res.created) {
        await deps.auditWriter.write({
          actorId: actor.userId,
          actorRole: actor.roles[0] ?? null,
          action: "VENDOR_PAYMENT_CREATED",
          entityType: "vendor_payment",
          entityId: res.payment.id,
          requestId,
          changes: {
            paymentReference: res.payment.paymentReference,
            dueDate: res.payment.dueDate,
            termsSnapshotDays: calc.effectiveDays,
          },
        });
      }
      return res;
    },

    async updatePayment(
      actor: AuthenticatedActor,
      id: string,
      input: UpdatePaymentInput,
      requestId: string,
    ): Promise<VendorPaymentRecord> {
      if (input.status === "APPROVED" || input.dueDateOverride) {
        assertFinanceApprove(actor);
      } else {
        assertFinanceWrite(actor);
      }
      const updated = await deps.repository.updatePaymentWithLock({
        id,
        targetStatus: input.status,
        dueDateOverride: input.dueDateOverride,
        dueDateOverrideReason: input.dueDateOverrideReason,
        notes: input.notes,
        actorId: actor.userId,
        now: new Date(),
      });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: input.dueDateOverride
          ? "VENDOR_PAYMENT_DUE_DATE_OVERRIDDEN"
          : "VENDOR_PAYMENT_UPDATED",
        entityType: "vendor_payment",
        entityId: id,
        requestId,
        changes: {
          updatedFields: Object.keys(input),
          status: updated.status,
        },
      });
      return updated;
    },

    async recordTransaction(
      actor: AuthenticatedActor,
      paymentId: string,
      input: RecordPaymentTransactionInput,
      requestId: string,
    ): Promise<{ payment: VendorPaymentRecord; transaction: VendorPaymentTxRecord }> {
      assertFinanceApprove(actor);
      const res = await deps.repository.recordTransactionWithLock({
        paymentId,
        amount: input.amount,
        currency: input.currency,
        paymentDate: input.paymentDate,
        transactionReference: input.transactionReference,
        idempotencyKey: input.idempotencyKey,
        notes: input.notes ?? null,
        actorId: actor.userId,
        now: new Date(),
      });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "VENDOR_PAYMENT_TX_RECORDED",
        entityType: "vendor_payment",
        entityId: paymentId,
        requestId,
        changes: {
          transactionId: res.transaction.id,
          newStatus: res.payment.status,
        },
      });
      return res;
    },

    // ── Account Team Scoped Client-Facing Billing ONLY ────────────────────
    async getAccountBillingSummary(actor: AuthenticatedActor): Promise<AccountBillingSummaryRow[]> {
      if (actor.roles.includes("SUPER_ADMIN") || actor.roles.includes("HR")) {
        return deps.repository.listAccountBillingSummaries();
      }
      if (actor.roles.includes("ACCOUNT_TEAM")) {
        assertAuthorized(actor, "billing:read_scoped");
        return deps.repository.listAccountBillingSummaries(actor.managedAccountIds);
      }
      throw new ForbiddenError("You do not have permission to access billing summaries.");
    },

    // ── Financial Reports & Ageing (BigInt Minor-Unit Safe) ───────────────
    async getReports(
      actor: AuthenticatedActor,
      query: PaymentReportsQuery,
      now = new Date(),
    ): Promise<PaymentReportSummary> {
      assertFinanceRead(actor);
      const [policy, rows] = await Promise.all([
        deps.repository.getPolicy(),
        deps.repository.listPayments(query),
      ]);

      const ageingCounts: Record<AgeingBucket, number> = {
        CURRENT: 0,
        DAYS_1_30: 0,
        DAYS_31_60: 0,
        DAYS_61_90: 0,
        DAYS_90_PLUS: 0,
      };
      const byCurrency = new Map<
        string,
        {
          approved: bigint;
          paid: bigint;
          outstanding: bigint;
          overdue: bigint;
          upcomingDueCount: number;
          overdueCount: number;
        }
      >();

      let paymentsAwaitingApproval = 0;
      let completedPayments = 0;

      for (const p of rows) {
        if (p.status === "PENDING_APPROVAL") paymentsAwaitingApproval += 1;
        if (p.status === "PAID") completedPayments += 1;

        const bucket = byCurrency.get(p.currency) ?? {
          approved: 0n,
          paid: 0n,
          outstanding: 0n,
          overdue: 0n,
          upcomingDueCount: 0,
          overdueCount: 0,
        };
        const totalM = parseMoneyToMinorUnits(p.totalAmount);
        const paidM = parseMoneyToMinorUnits(p.amountPaid);
        const remainingM = parseMoneyToMinorUnits(subtractMoney(p.totalAmount, p.amountPaid));

        if (p.status !== "DRAFT" && p.status !== "CANCELLED") {
          bucket.approved += totalM;
          bucket.paid += paidM;
          if (p.status !== "PAID") {
            bucket.outstanding += remainingM;
            const daysLeft = daysUntilDueDate(p.dueDate, now, policy.timezone);
            if (daysLeft < 0) {
              bucket.overdue += remainingM;
              bucket.overdueCount += 1;
              ageingCounts[classifyAgeingBucket(-daysLeft)] += 1;
            } else {
              if (daysLeft <= 7) bucket.upcomingDueCount += 1;
              ageingCounts.CURRENT += 1;
            }
          }
        }
        byCurrency.set(p.currency, bucket);
      }

      return {
        currencyTotals: Array.from(byCurrency.entries()).map(([currency, b]) => ({
          currency,
          totalApprovedObligations: formatMinorUnits(b.approved),
          totalPaid: formatMinorUnits(b.paid),
          totalOutstanding: formatMinorUnits(b.outstanding),
          totalOverdue: formatMinorUnits(b.overdue),
          upcomingDueCount: b.upcomingDueCount,
          overdueCount: b.overdueCount,
        })),
        ageingCounts,
        paymentsAwaitingApproval,
        completedPayments,
        rows,
      };
    },

    async listReminders(
      actor: AuthenticatedActor,
      limit = 100,
    ): Promise<VendorPaymentEventRecord[]> {
      assertFinanceRead(actor);
      return deps.repository.listPaymentEvents(undefined, limit);
    },

    // ── Automated Due-Date Reminders & Overdue Escalation (DRY_RUN) ───────
    async runPaymentReminderSweep(
      requestId: string,
      now = new Date(),
      automationRunId?: string | null,
    ): Promise<{
      paymentsChecked: number;
      remindersCreated: number;
      escalationsCreated: number;
      skippedExcluded: number;
    }> {
      const [policy, payments, hrUsers, adminUsers] = await Promise.all([
        deps.repository.getPolicy(),
        deps.repository.listPayments({}),
        deps.repository.listRoleUserIds("HR"),
        deps.repository.listRoleUserIds("SUPER_ADMIN"),
      ]);

      let remindersCreated = 0;
      let escalationsCreated = 0;
      let skippedExcluded = 0;

      for (const p of payments) {
        // Recheck latest status immediately before generating any reminder/escalation.
        if (REMINDER_EXCLUDED_STATUSES.has(p.status)) {
          skippedExcluded += 1;
          continue;
        }
        const daysLeft = daysUntilDueDate(p.dueDate, now, policy.timezone);

        // Pre-due / due-today reminders (default: 7, 3, 1, 0 days before due date).
        if (policy.reminderDaysBefore.includes(daysLeft)) {
          const ev = await deps.repository.createEventIdempotent({
            paymentId: p.id,
            eventType: "DUE_REMINDER",
            reminderOffsetDays: daysLeft,
            recipientType: "HR",
            messageSummary:
              daysLeft === 0
                ? `Payment ${p.paymentReference} is due today (${p.dueDate}).`
                : `Payment ${p.paymentReference} is due in ${daysLeft} day(s) (${p.dueDate}).`,
            idempotencyKey: `vp_rem:${p.id}:d${daysLeft}`,
            automationRunId: automationRunId ?? null,
          });
          if (ev.created) {
            remindersCreated += 1;
            // Strictly omit vendor pay rates, margins, and tax IDs from notification bodies.
            await notifyFinanceUsers({
              userIds: hrUsers,
              paymentId: p.id,
              title:
                daysLeft === 0
                  ? `Payment due today: ${p.paymentReference}`
                  : `Payment due in ${daysLeft}d: ${p.paymentReference}`,
              body: `Scheduled vendor payment obligation ${p.paymentReference} has due date ${p.dueDate}. Open Payments workspace for authorized details.`,
              severity: daysLeft <= 1 ? "ACTION_REQUIRED" : "INFO",
              idempotencyPrefix: `vp_rem_n:${p.id}:d${daysLeft}`,
              requestId,
            });
          }
        }

        // Overdue escalation — never marks payment as PAID automatically.
        const daysOverdue = -daysLeft;
        if (daysOverdue >= policy.overdueEscalationHrDays) {
          const hrEv = await deps.repository.createEventIdempotent({
            paymentId: p.id,
            eventType: "OVERDUE_ESCALATION_HR",
            reminderOffsetDays: daysLeft,
            recipientType: "HR",
            messageSummary: `Payment ${p.paymentReference} is overdue by ${daysOverdue} day(s) (due ${p.dueDate}).`,
            idempotencyKey: `vp_ovd_hr:${p.id}:${now.toISOString().slice(0, 10)}`,
            automationRunId: automationRunId ?? null,
          });
          if (hrEv.created) {
            escalationsCreated += 1;
            await notifyFinanceUsers({
              userIds: hrUsers,
              paymentId: p.id,
              title: `Overdue payment: ${p.paymentReference}`,
              body: `Payment obligation ${p.paymentReference} is ${daysOverdue} day(s) past due (${p.dueDate}). Review status in Payments.`,
              severity: "WARNING",
              idempotencyPrefix: `vp_ovd_hr_n:${p.id}:${now.toISOString().slice(0, 10)}`,
              requestId,
            });
          }
        }
        if (daysOverdue >= policy.overdueEscalationAdminDays) {
          const adminEv = await deps.repository.createEventIdempotent({
            paymentId: p.id,
            eventType: "OVERDUE_ESCALATION_ADMIN",
            reminderOffsetDays: daysLeft,
            recipientType: "SUPER_ADMIN",
            messageSummary: `Admin escalation: payment ${p.paymentReference} overdue by ${daysOverdue} day(s).`,
            idempotencyKey: `vp_ovd_adm:${p.id}:${now.toISOString().slice(0, 10)}`,
            automationRunId: automationRunId ?? null,
          });
          if (adminEv.created) {
            escalationsCreated += 1;
            await notifyFinanceUsers({
              userIds: adminUsers,
              paymentId: p.id,
              title: `Admin escalation — overdue ${p.paymentReference}`,
              body: `Payment obligation ${p.paymentReference} exceeded the ${policy.overdueEscalationAdminDays}-day overdue escalation threshold.`,
              severity: "URGENT",
              idempotencyPrefix: `vp_ovd_adm_n:${p.id}:${now.toISOString().slice(0, 10)}`,
              requestId,
            });
          }
        }
      }

      return {
        paymentsChecked: payments.length,
        remindersCreated,
        escalationsCreated,
        skippedExcluded,
      };
    },
  };
}
