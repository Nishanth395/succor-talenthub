import "server-only";

import { and, desc, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import {
  accountCommercialTerms,
  accounts,
  candidates,
  organizationSettings,
  roles,
  userRoles,
  users,
  vendorAgreements,
  vendorInvoices,
  vendorPaymentEvents,
  vendorPayments,
  vendorPaymentTransactions,
  vendors,
} from "@/lib/db/schema";
import { ConflictError, NotFoundError, ValidationError } from "@/lib/errors";
import { addMoney, compareMoney, subtractMoney } from "@/modules/vendors-payments/money";
import {
  type AgreementStatus,
  type DueDateBasis,
  type InvoiceApprovalStatus,
  type InvoicePaymentStatus,
  type PaymentEventType,
  type PaymentReportsQuery,
  type PaymentTermsType,
  type VendorPaymentPolicy,
  vendorPaymentPolicySchema,
  type VendorPaymentStatus,
  type VendorStatus,
  type VendorType,
} from "@/modules/vendors-payments/schemas";
import {
  assertValidInvoiceApprovalTransition,
  assertValidPaymentTransition,
  maskTaxId,
} from "@/modules/vendors-payments/transitions";

export interface SafeVendorRecord {
  id: string;
  vendorCode: string;
  legalName: string;
  vendorType: VendorType;
  classification: string | null;
  primaryContactName: string | null;
  primaryContactEmail: string | null;
  primaryContactPhone: string | null;
  addressLine1: string | null;
  city: string | null;
  state: string | null;
  postalCode: string | null;
  country: string | null;
  taxIdMasked: string | null;
  status: VendorStatus;
  defaultPaymentTermsType: PaymentTermsType;
  defaultPaymentTermsDays: number;
  defaultDueDateBasis: DueDateBasis;
  defaultCurrency: string;
  agreementStartDate: string | null;
  agreementEndDate: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VendorAgreementRecord {
  id: string;
  vendorId: string;
  agreementReference: string;
  startDate: string;
  endDate: string | null;
  paymentTermsType: PaymentTermsType;
  paymentTermsDays: number;
  dueDateBasis: DueDateBasis;
  currency: string;
  status: AgreementStatus;
  documentStorageKey: string | null;
  documentFilename: string | null;
  notes: string | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VendorInvoiceRecord {
  id: string;
  vendorId: string;
  vendorName: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  receivedDate: string;
  dueDate: string;
  subtotalAmount: string;
  taxAmount: string;
  totalAmount: string;
  currency: string;
  accountId: string | null;
  assignmentId: string | null;
  timesheetId: string | null;
  documentStorageKey: string | null;
  documentFilename: string | null;
  documentMimeType: string | null;
  approvalStatus: InvoiceApprovalStatus;
  paymentStatus: InvoicePaymentStatus;
  comments: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VendorPaymentRecord {
  id: string;
  paymentReference: string;
  idempotencyKey: string;
  vendorId: string;
  vendorName: string | null;
  candidateId: string | null;
  candidateName: string | null;
  accountId: string | null;
  accountName: string | null;
  jobId: string | null;
  assignmentId: string | null;
  invoiceId: string | null;
  agreementId: string | null;
  timesheetId: string | null;
  description: string;
  servicePeriodStart: string | null;
  servicePeriodEnd: string | null;
  subtotalAmount: string;
  taxAmount: string;
  totalAmount: string;
  amountPaid: string;
  currency: string;
  termsSnapshotType: PaymentTermsType;
  termsSnapshotDays: number;
  termsSnapshotBasis: DueDateBasis;
  dueDate: string;
  dueDateOverrideReason: string | null;
  dueDateOverriddenBy: string | null;
  dueDateOverriddenAt: Date | null;
  status: VendorPaymentStatus;
  paidAt: Date | null;
  notes: string | null;
  approvedBy: string | null;
  approvedAt: Date | null;
  createdAt: Date;
  updatedAt: Date;
}

export interface VendorPaymentTxRecord {
  id: string;
  paymentId: string;
  amount: string;
  currency: string;
  paymentDate: string;
  transactionReference: string;
  notes: string | null;
  recordedBy: string;
  createdAt: Date;
}

export interface VendorPaymentEventRecord {
  id: string;
  paymentId: string;
  eventType: PaymentEventType;
  reminderOffsetDays: number | null;
  recipientType: string | null;
  recipientUserId: string | null;
  messageSummary: string;
  acknowledgedAt: Date | null;
  resolvedAt: Date | null;
  idempotencyKey: string;
  createdAt: Date;
}

export interface AccountBillingSummaryRow {
  accountId: string;
  accountName: string;
  currency: string;
  paymentTermsDays: number | null;
  defaultBillRateMin: string | null;
  defaultBillRateMax: string | null;
  contractReference: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
}

export interface VendorsPaymentsRepository {
  getPolicy(): Promise<VendorPaymentPolicy>;
  listRoleUserIds(roleCode: "HR" | "SUPER_ADMIN"): Promise<string[]>;
  listVendors(search?: string): Promise<SafeVendorRecord[]>;
  findVendorById(id: string): Promise<SafeVendorRecord | null>;
  createVendor(params: {
    vendorCode: string;
    legalName: string;
    normalizedName: string;
    vendorType: VendorType;
    classification: string | null;
    primaryContactName: string | null;
    primaryContactEmail: string | null;
    primaryContactPhone: string | null;
    addressLine1: string | null;
    city: string | null;
    state: string | null;
    postalCode: string | null;
    country: string | null;
    taxIdValue: string | null;
    taxIdNormalized: string | null;
    taxIdLast4: string | null;
    status: VendorStatus;
    defaultPaymentTermsType: PaymentTermsType;
    defaultPaymentTermsDays: number;
    defaultDueDateBasis: DueDateBasis;
    defaultCurrency: string;
    agreementStartDate: string | null;
    agreementEndDate: string | null;
    notes: string | null;
    actorId: string;
  }): Promise<SafeVendorRecord>;
  updateVendor(
    id: string,
    patch: Partial<{
      legalName: string;
      normalizedName: string;
      vendorType: VendorType;
      classification: string | null;
      primaryContactName: string | null;
      primaryContactEmail: string | null;
      primaryContactPhone: string | null;
      status: VendorStatus;
      defaultPaymentTermsType: PaymentTermsType;
      defaultPaymentTermsDays: number;
      defaultDueDateBasis: DueDateBasis;
      defaultCurrency: string;
      notes: string | null;
      updatedBy: string;
    }>,
  ): Promise<SafeVendorRecord>;
  listAgreements(vendorId: string): Promise<VendorAgreementRecord[]>;
  findAgreementById(id: string): Promise<VendorAgreementRecord | null>;
  createAgreement(params: {
    vendorId: string;
    agreementReference: string;
    startDate: string;
    endDate: string | null;
    paymentTermsType: PaymentTermsType;
    paymentTermsDays: number;
    dueDateBasis: DueDateBasis;
    currency: string;
    status: AgreementStatus;
    notes: string | null;
    actorId: string;
  }): Promise<VendorAgreementRecord>;
  listInvoices(vendorId?: string): Promise<VendorInvoiceRecord[]>;
  findInvoiceById(id: string): Promise<VendorInvoiceRecord | null>;
  createInvoice(params: {
    vendorId: string;
    invoiceNumber: string;
    normalizedInvoiceNumber: string;
    invoiceDate: string;
    receivedDate: string;
    dueDate: string;
    subtotalAmount: string;
    taxAmount: string;
    totalAmount: string;
    currency: string;
    accountId: string | null;
    assignmentId: string | null;
    timesheetId: string | null;
    comments: string | null;
    actorId: string;
  }): Promise<VendorInvoiceRecord>;
  attachInvoiceDocument(params: {
    id: string;
    storageKey: string;
    filename: string;
    mimeType: string;
    sha256: string | null;
    actorId: string;
  }): Promise<VendorInvoiceRecord>;
  updateInvoiceApproval(params: {
    id: string;
    approvalStatus: InvoiceApprovalStatus;
    comments: string | null;
    actorId: string;
    now: Date;
  }): Promise<VendorInvoiceRecord>;
  listPayments(query: PaymentReportsQuery): Promise<VendorPaymentRecord[]>;
  findPaymentById(id: string): Promise<VendorPaymentRecord | null>;
  listPaymentTransactions(paymentId: string): Promise<VendorPaymentTxRecord[]>;
  listPaymentEvents(paymentId?: string, limit?: number): Promise<VendorPaymentEventRecord[]>;
  createPayment(params: {
    paymentReference: string;
    idempotencyKey: string;
    vendorId: string;
    candidateId: string | null;
    accountId: string | null;
    jobId: string | null;
    assignmentId: string | null;
    invoiceId: string | null;
    agreementId: string | null;
    timesheetId: string | null;
    description: string;
    servicePeriodStart: string | null;
    servicePeriodEnd: string | null;
    subtotalAmount: string;
    taxAmount: string;
    totalAmount: string;
    currency: string;
    termsSnapshotType: PaymentTermsType;
    termsSnapshotDays: number;
    termsSnapshotBasis: DueDateBasis;
    dueDate: string;
    dueDateOverrideReason: string | null;
    notes: string | null;
    actorId: string;
    now: Date;
  }): Promise<{ payment: VendorPaymentRecord; created: boolean }>;
  updatePaymentWithLock(params: {
    id: string;
    targetStatus?: VendorPaymentStatus;
    dueDateOverride?: string;
    dueDateOverrideReason?: string;
    notes?: string | null;
    actorId: string;
    now: Date;
  }): Promise<VendorPaymentRecord>;
  recordTransactionWithLock(params: {
    paymentId: string;
    amount: string;
    currency: string;
    paymentDate: string;
    transactionReference: string;
    idempotencyKey: string;
    notes: string | null;
    actorId: string;
    now: Date;
  }): Promise<{ payment: VendorPaymentRecord; transaction: VendorPaymentTxRecord }>;
  createEventIdempotent(params: {
    paymentId: string;
    eventType: PaymentEventType;
    reminderOffsetDays?: number | null;
    recipientType?: string | null;
    recipientUserId?: string | null;
    messageSummary: string;
    idempotencyKey: string;
    automationRunId?: string | null;
    createdBy?: string | null;
  }): Promise<{ event: VendorPaymentEventRecord; created: boolean }>;
  listAccountBillingSummaries(allowedAccountIds?: string[]): Promise<AccountBillingSummaryRow[]>;
}

function mapVendor(row: typeof vendors.$inferSelect): SafeVendorRecord {
  return {
    id: row.id,
    vendorCode: row.vendorCode,
    legalName: row.legalName,
    vendorType: row.vendorType as VendorType,
    classification: row.classification,
    primaryContactName: row.primaryContactName,
    primaryContactEmail: row.primaryContactEmail,
    primaryContactPhone: row.primaryContactPhone,
    addressLine1: row.addressLine1,
    city: row.city,
    state: row.state,
    postalCode: row.postalCode,
    country: row.country,
    // Strictly never return raw `taxIdValue` or `taxIdNormalized`.
    taxIdMasked: row.taxIdLast4 ? maskTaxId(row.taxIdValue ?? `****${row.taxIdLast4}`) : null,
    status: row.status as VendorStatus,
    defaultPaymentTermsType: row.defaultPaymentTermsType as PaymentTermsType,
    defaultPaymentTermsDays: row.defaultPaymentTermsDays,
    defaultDueDateBasis: row.defaultDueDateBasis as DueDateBasis,
    defaultCurrency: row.defaultCurrency.trim(),
    agreementStartDate: row.agreementStartDate,
    agreementEndDate: row.agreementEndDate,
    notes: row.notes,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

function mapAgreement(row: typeof vendorAgreements.$inferSelect): VendorAgreementRecord {
  return {
    ...row,
    paymentTermsType: row.paymentTermsType as PaymentTermsType,
    dueDateBasis: row.dueDateBasis as DueDateBasis,
    currency: row.currency.trim(),
    status: row.status as AgreementStatus,
  };
}

function mapInvoice(
  row: typeof vendorInvoices.$inferSelect,
  vendorName: string | null = null,
): VendorInvoiceRecord {
  return {
    ...row,
    vendorName,
    currency: row.currency.trim(),
    approvalStatus: row.approvalStatus as InvoiceApprovalStatus,
    paymentStatus: row.paymentStatus as InvoicePaymentStatus,
  };
}

function mapPayment(
  row: typeof vendorPayments.$inferSelect,
  joins?: {
    vendorName?: string | null;
    candidateName?: string | null;
    accountName?: string | null;
  },
): VendorPaymentRecord {
  return {
    ...row,
    currency: row.currency.trim(),
    termsSnapshotType: row.termsSnapshotType as PaymentTermsType,
    termsSnapshotBasis: row.termsSnapshotBasis as DueDateBasis,
    status: row.status as VendorPaymentStatus,
    vendorName: joins?.vendorName ?? null,
    candidateName: joins?.candidateName ?? null,
    accountName: joins?.accountName ?? null,
  };
}

function mapTx(row: typeof vendorPaymentTransactions.$inferSelect): VendorPaymentTxRecord {
  return { ...row, currency: row.currency.trim() };
}

function mapEvent(row: typeof vendorPaymentEvents.$inferSelect): VendorPaymentEventRecord {
  return { ...row, eventType: row.eventType as PaymentEventType };
}

export function createDrizzleVendorsPaymentsRepository(): VendorsPaymentsRepository {
  return {
    async getPolicy() {
      const db = getDb();
      const [row] = await db
        .select({ value: organizationSettings.value })
        .from(organizationSettings)
        .where(eq(organizationSettings.key, "vendor_payment_policy"))
        .limit(1);
      const parsed = vendorPaymentPolicySchema.safeParse(row?.value ?? {});
      return parsed.success ? parsed.data : vendorPaymentPolicySchema.parse({});
    },

    async listRoleUserIds(roleCode) {
      const db = getDb();
      const rows = await db
        .select({ userId: userRoles.userId })
        .from(userRoles)
        .innerJoin(roles, eq(roles.id, userRoles.roleId))
        .innerJoin(users, eq(users.id, userRoles.userId))
        .where(and(eq(roles.code, roleCode), eq(users.isActive, true), isNull(users.deletedAt)));
      return rows.map((r) => r.userId);
    },

    async listVendors(search) {
      const db = getDb();
      const conditions = [isNull(vendors.deletedAt)];
      if (search?.trim()) {
        const pattern = `%${search.trim()}%`;
        conditions.push(sql`${vendors.legalName} ILIKE ${pattern}`);
      }
      const rows = await db
        .select()
        .from(vendors)
        .where(and(...conditions))
        .orderBy(desc(vendors.updatedAt))
        .limit(100);
      return rows.map(mapVendor);
    },

    async findVendorById(id) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(vendors)
        .where(and(eq(vendors.id, id), isNull(vendors.deletedAt)))
        .limit(1);
      return row ? mapVendor(row) : null;
    },

    async createVendor(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(vendors)
        .values({
          vendorCode: params.vendorCode,
          legalName: params.legalName,
          normalizedName: params.normalizedName,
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
          taxIdValue: params.taxIdValue,
          taxIdNormalized: params.taxIdNormalized,
          taxIdLast4: params.taxIdLast4,
          status: params.status,
          defaultPaymentTermsType: params.defaultPaymentTermsType,
          defaultPaymentTermsDays: params.defaultPaymentTermsDays,
          defaultDueDateBasis: params.defaultDueDateBasis,
          defaultCurrency: params.defaultCurrency,
          agreementStartDate: params.agreementStartDate,
          agreementEndDate: params.agreementEndDate,
          notes: params.notes,
          createdBy: params.actorId,
          updatedBy: params.actorId,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted) {
        throw new ConflictError("A vendor with the same business name or tax ID already exists.");
      }
      return mapVendor(inserted);
    },

    async updateVendor(id, patch) {
      const db = getDb();
      const [updated] = await db
        .update(vendors)
        .set({ ...patch, updatedAt: new Date() })
        .where(and(eq(vendors.id, id), isNull(vendors.deletedAt)))
        .returning();
      if (!updated) throw new NotFoundError("Vendor not found.");
      return mapVendor(updated);
    },

    async listAgreements(vendorId) {
      const db = getDb();
      const rows = await db
        .select()
        .from(vendorAgreements)
        .where(eq(vendorAgreements.vendorId, vendorId))
        .orderBy(desc(vendorAgreements.startDate));
      return rows.map(mapAgreement);
    },

    async findAgreementById(id) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(vendorAgreements)
        .where(eq(vendorAgreements.id, id))
        .limit(1);
      return row ? mapAgreement(row) : null;
    },

    async createAgreement(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(vendorAgreements)
        .values({
          vendorId: params.vendorId,
          agreementReference: params.agreementReference,
          startDate: params.startDate,
          endDate: params.endDate,
          paymentTermsType: params.paymentTermsType,
          paymentTermsDays: params.paymentTermsDays,
          dueDateBasis: params.dueDateBasis,
          currency: params.currency,
          status: params.status,
          notes: params.notes,
          createdBy: params.actorId,
          updatedBy: params.actorId,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted) {
        throw new ConflictError("An agreement with this reference already exists for the vendor.");
      }
      return mapAgreement(inserted);
    },

    async listInvoices(vendorId) {
      const db = getDb();
      const rows = await db
        .select({ inv: vendorInvoices, vendorName: vendors.legalName })
        .from(vendorInvoices)
        .innerJoin(vendors, eq(vendorInvoices.vendorId, vendors.id))
        .where(vendorId ? eq(vendorInvoices.vendorId, vendorId) : undefined)
        .orderBy(desc(vendorInvoices.dueDate))
        .limit(100);
      return rows.map((r) => mapInvoice(r.inv, r.vendorName));
    },

    async findInvoiceById(id) {
      const db = getDb();
      const [row] = await db
        .select({ inv: vendorInvoices, vendorName: vendors.legalName })
        .from(vendorInvoices)
        .innerJoin(vendors, eq(vendorInvoices.vendorId, vendors.id))
        .where(eq(vendorInvoices.id, id))
        .limit(1);
      return row ? mapInvoice(row.inv, row.vendorName) : null;
    },

    async createInvoice(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(vendorInvoices)
        .values({
          vendorId: params.vendorId,
          invoiceNumber: params.invoiceNumber,
          normalizedInvoiceNumber: params.normalizedInvoiceNumber,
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
          comments: params.comments,
          createdBy: params.actorId,
          updatedBy: params.actorId,
        })
        .onConflictDoNothing()
        .returning();
      if (!inserted) {
        throw new ConflictError("An invoice with the same number already exists for this vendor.");
      }
      return mapInvoice(inserted);
    },

    async attachInvoiceDocument(params) {
      const db = getDb();
      const [updated] = await db
        .update(vendorInvoices)
        .set({
          documentStorageKey: params.storageKey,
          documentFilename: params.filename,
          documentMimeType: params.mimeType,
          documentSha256: params.sha256,
          updatedBy: params.actorId,
          updatedAt: new Date(),
        })
        .where(eq(vendorInvoices.id, params.id))
        .returning();
      if (!updated) throw new NotFoundError("Invoice not found.");
      return mapInvoice(updated);
    },

    async updateInvoiceApproval(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(vendorInvoices)
          .where(eq(vendorInvoices.id, params.id))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Invoice not found.");
        assertValidInvoiceApprovalTransition(
          current.approvalStatus as InvoiceApprovalStatus,
          params.approvalStatus,
        );
        const [updated] = await tx
          .update(vendorInvoices)
          .set({
            approvalStatus: params.approvalStatus,
            comments: params.comments ?? current.comments,
            approvedBy: params.approvalStatus === "APPROVED" ? params.actorId : current.approvedBy,
            approvedAt: params.approvalStatus === "APPROVED" ? params.now : current.approvedAt,
            updatedBy: params.actorId,
            updatedAt: params.now,
          })
          .where(eq(vendorInvoices.id, params.id))
          .returning();
        return mapInvoice(updated!);
      });
    },

    async listPayments(query) {
      const db = getDb();
      const conditions = [];
      if (query.vendorId) conditions.push(eq(vendorPayments.vendorId, query.vendorId));
      if (query.accountId) conditions.push(eq(vendorPayments.accountId, query.accountId));
      if (query.candidateId) conditions.push(eq(vendorPayments.candidateId, query.candidateId));
      if (query.jobId) conditions.push(eq(vendorPayments.jobId, query.jobId));
      if (query.assignmentId) conditions.push(eq(vendorPayments.assignmentId, query.assignmentId));
      if (query.invoiceId) conditions.push(eq(vendorPayments.invoiceId, query.invoiceId));
      if (query.status) conditions.push(eq(vendorPayments.status, query.status));
      if (query.currency) conditions.push(eq(vendorPayments.currency, query.currency));
      if (query.dueDateFrom) conditions.push(gte(vendorPayments.dueDate, query.dueDateFrom));
      if (query.dueDateTo) conditions.push(lte(vendorPayments.dueDate, query.dueDateTo));

      const rows = await db
        .select({
          pay: vendorPayments,
          vendorName: vendors.legalName,
          candidateName: candidates.fullName,
          accountName: accounts.name,
        })
        .from(vendorPayments)
        .innerJoin(vendors, eq(vendorPayments.vendorId, vendors.id))
        .leftJoin(candidates, eq(vendorPayments.candidateId, candidates.id))
        .leftJoin(accounts, eq(vendorPayments.accountId, accounts.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(vendorPayments.dueDate))
        .limit(200);
      return rows.map((r) =>
        mapPayment(r.pay, {
          vendorName: r.vendorName,
          candidateName: r.candidateName,
          accountName: r.accountName,
        }),
      );
    },

    async findPaymentById(id) {
      const db = getDb();
      const [row] = await db
        .select({
          pay: vendorPayments,
          vendorName: vendors.legalName,
          candidateName: candidates.fullName,
          accountName: accounts.name,
        })
        .from(vendorPayments)
        .innerJoin(vendors, eq(vendorPayments.vendorId, vendors.id))
        .leftJoin(candidates, eq(vendorPayments.candidateId, candidates.id))
        .leftJoin(accounts, eq(vendorPayments.accountId, accounts.id))
        .where(eq(vendorPayments.id, id))
        .limit(1);
      return row
        ? mapPayment(row.pay, {
            vendorName: row.vendorName,
            candidateName: row.candidateName,
            accountName: row.accountName,
          })
        : null;
    },

    async listPaymentTransactions(paymentId) {
      const db = getDb();
      const rows = await db
        .select()
        .from(vendorPaymentTransactions)
        .where(eq(vendorPaymentTransactions.paymentId, paymentId))
        .orderBy(desc(vendorPaymentTransactions.paymentDate));
      return rows.map(mapTx);
    },

    async listPaymentEvents(paymentId, limit = 100) {
      const db = getDb();
      const rows = await db
        .select()
        .from(vendorPaymentEvents)
        .where(paymentId ? eq(vendorPaymentEvents.paymentId, paymentId) : undefined)
        .orderBy(desc(vendorPaymentEvents.createdAt))
        .limit(limit);
      return rows.map(mapEvent);
    },

    async createPayment(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(vendorPayments)
        .values({
          paymentReference: params.paymentReference,
          idempotencyKey: params.idempotencyKey,
          vendorId: params.vendorId,
          candidateId: params.candidateId,
          accountId: params.accountId,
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
          notes: params.notes,
          createdBy: params.actorId,
          updatedBy: params.actorId,
        })
        .onConflictDoNothing({ target: vendorPayments.idempotencyKey })
        .returning();

      if (inserted) return { payment: mapPayment(inserted), created: true };
      const [existing] = await db
        .select()
        .from(vendorPayments)
        .where(eq(vendorPayments.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (!existing) throw new Error("Failed to resolve idempotent vendor payment.");
      return { payment: mapPayment(existing), created: false };
    },

    async updatePaymentWithLock(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(vendorPayments)
          .where(eq(vendorPayments.id, params.id))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Payment not found.");

        const prevStatus = current.status as VendorPaymentStatus;
        if (params.targetStatus && params.targetStatus !== prevStatus) {
          assertValidPaymentTransition(prevStatus, params.targetStatus);
        }

        const patch: Partial<typeof vendorPayments.$inferInsert> = {
          updatedBy: params.actorId,
          updatedAt: params.now,
        };
        if (params.targetStatus) {
          patch.status = params.targetStatus;
          if (params.targetStatus === "APPROVED") {
            patch.approvedBy = params.actorId;
            patch.approvedAt = params.now;
          }
          if (params.targetStatus === "PAID") {
            patch.paidAt = params.now;
          }
        }
        if (params.notes !== undefined) patch.notes = params.notes;
        if (params.dueDateOverride) {
          if (!params.dueDateOverrideReason) {
            throw new ValidationError("A reason is required to override a payment due date.");
          }
          patch.dueDate = params.dueDateOverride;
          patch.dueDateOverrideReason = params.dueDateOverrideReason;
          patch.dueDateOverriddenBy = params.actorId;
          patch.dueDateOverriddenAt = params.now;
        }

        const [updated] = await tx
          .update(vendorPayments)
          .set(patch)
          .where(eq(vendorPayments.id, params.id))
          .returning();

        if (params.dueDateOverride) {
          await tx.insert(vendorPaymentEvents).values({
            paymentId: params.id,
            eventType: "DUE_DATE_OVERRIDE",
            messageSummary: `Due date overridden from ${current.dueDate} to ${params.dueDateOverride}. Reason: ${params.dueDateOverrideReason}`,
            idempotencyKey: `override:${params.id}:${params.now.getTime()}`,
            createdBy: params.actorId,
          });
        }
        if (params.targetStatus && params.targetStatus !== prevStatus) {
          await tx.insert(vendorPaymentEvents).values({
            paymentId: params.id,
            eventType: "STATUS_CHANGE",
            messageSummary: `Status changed from ${prevStatus} to ${params.targetStatus}.`,
            idempotencyKey: `status:${params.id}:${params.targetStatus}:${params.now.getTime()}`,
            createdBy: params.actorId,
          });
        }
        return mapPayment(updated!);
      });
    },

    async recordTransactionWithLock(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [current] = await tx
          .select()
          .from(vendorPayments)
          .where(eq(vendorPayments.id, params.paymentId))
          .for("update")
          .limit(1);
        if (!current) throw new NotFoundError("Payment not found.");

        const status = current.status as VendorPaymentStatus;
        if (status === "PAID" || status === "CANCELLED" || status === "DRAFT") {
          throw new ConflictError(`Cannot record payment transaction when status is ${status}.`);
        }
        if (current.currency.trim() !== params.currency) {
          throw new ValidationError(
            `Transaction currency (${params.currency}) must match payment currency (${current.currency.trim()}).`,
          );
        }

        const remaining = subtractMoney(current.totalAmount, current.amountPaid);
        if (compareMoney(params.amount, remaining) > 0) {
          throw new ValidationError(
            `Transaction amount (${params.amount}) exceeds remaining balance (${remaining}).`,
          );
        }

        const [txRow] = await tx
          .insert(vendorPaymentTransactions)
          .values({
            paymentId: params.paymentId,
            amount: params.amount,
            currency: params.currency,
            paymentDate: params.paymentDate,
            transactionReference: params.transactionReference,
            notes: params.notes,
            idempotencyKey: params.idempotencyKey,
            recordedBy: params.actorId,
          })
          .onConflictDoNothing({ target: vendorPaymentTransactions.idempotencyKey })
          .returning();

        if (!txRow) {
          throw new ConflictError("Duplicate payment transaction idempotency key.");
        }

        const newPaid = addMoney(current.amountPaid, params.amount);
        const isFullyPaid = compareMoney(newPaid, current.totalAmount) === 0;
        const nextStatus: VendorPaymentStatus = isFullyPaid ? "PAID" : "PARTIALLY_PAID";

        const [updated] = await tx
          .update(vendorPayments)
          .set({
            amountPaid: newPaid,
            status: nextStatus,
            paidAt: isFullyPaid ? params.now : current.paidAt,
            updatedBy: params.actorId,
            updatedAt: params.now,
          })
          .where(eq(vendorPayments.id, params.paymentId))
          .returning();

        if (current.invoiceId) {
          await tx
            .update(vendorInvoices)
            .set({
              paymentStatus: isFullyPaid ? "PAID" : "PARTIALLY_PAID",
              updatedBy: params.actorId,
              updatedAt: params.now,
            })
            .where(eq(vendorInvoices.id, current.invoiceId));
        }

        await tx.insert(vendorPaymentEvents).values({
          paymentId: params.paymentId,
          eventType: "STATUS_CHANGE",
          messageSummary: `Recorded ${params.currency} ${params.amount} (ref ${params.transactionReference}). Status: ${nextStatus}.`,
          idempotencyKey: `tx_ev:${txRow.id}`,
          createdBy: params.actorId,
        });

        return { payment: mapPayment(updated!), transaction: mapTx(txRow) };
      });
    },

    async createEventIdempotent(params) {
      const db = getDb();
      const [inserted] = await db
        .insert(vendorPaymentEvents)
        .values({
          paymentId: params.paymentId,
          eventType: params.eventType,
          reminderOffsetDays: params.reminderOffsetDays ?? null,
          recipientType: params.recipientType ?? null,
          recipientUserId: params.recipientUserId ?? null,
          messageSummary: params.messageSummary,
          idempotencyKey: params.idempotencyKey,
          automationRunId: params.automationRunId ?? null,
          createdBy: params.createdBy ?? null,
        })
        .onConflictDoNothing({ target: vendorPaymentEvents.idempotencyKey })
        .returning();
      if (inserted) return { event: mapEvent(inserted), created: true };
      const [existing] = await db
        .select()
        .from(vendorPaymentEvents)
        .where(eq(vendorPaymentEvents.idempotencyKey, params.idempotencyKey))
        .limit(1);
      if (!existing) throw new Error("Failed to resolve idempotent vendor payment event.");
      return { event: mapEvent(existing), created: false };
    },

    async listAccountBillingSummaries(allowedAccountIds) {
      const db = getDb();
      if (allowedAccountIds !== undefined && allowedAccountIds.length === 0) return [];
      const conditions = [eq(accountCommercialTerms.isActive, true)];
      if (allowedAccountIds !== undefined) {
        conditions.push(inArray(accountCommercialTerms.accountId, allowedAccountIds));
      }
      const rows = await db
        .select({
          accountId: accountCommercialTerms.accountId,
          accountName: accounts.name,
          currency: accountCommercialTerms.currency,
          paymentTermsDays: accountCommercialTerms.paymentTermsDays,
          defaultBillRateMin: accountCommercialTerms.defaultBillRateMin,
          defaultBillRateMax: accountCommercialTerms.defaultBillRateMax,
          contractReference: accountCommercialTerms.contractReference,
          effectiveFrom: accountCommercialTerms.effectiveFrom,
          effectiveTo: accountCommercialTerms.effectiveTo,
        })
        .from(accountCommercialTerms)
        .innerJoin(accounts, eq(accountCommercialTerms.accountId, accounts.id))
        .where(and(...conditions))
        .orderBy(desc(accountCommercialTerms.effectiveFrom));
      return rows.map((r) => ({ ...r, currency: r.currency.trim() }));
    },
  };
}
