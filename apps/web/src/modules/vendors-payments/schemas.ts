import { z } from "zod";

export const VENDOR_TYPES = [
  "STAFFING",
  "CONSULTING",
  "CONTRACTOR",
  "TECHNOLOGY",
  "OTHER",
] as const;
export type VendorType = (typeof VENDOR_TYPES)[number];

export const VENDOR_STATUSES = ["ACTIVE", "INACTIVE", "SUSPENDED"] as const;
export type VendorStatus = (typeof VENDOR_STATUSES)[number];

export const PAYMENT_TERMS_TYPES = [
  "NET_7",
  "NET_15",
  "NET_30",
  "NET_45",
  "NET_60",
  "CUSTOM",
] as const;
export type PaymentTermsType = (typeof PAYMENT_TERMS_TYPES)[number];

export const DUE_DATE_BASES = ["INVOICE_DATE", "RECEIVED_DATE"] as const;
export type DueDateBasis = (typeof DUE_DATE_BASES)[number];

export const AGREEMENT_STATUSES = ["DRAFT", "ACTIVE", "EXPIRED", "TERMINATED"] as const;
export type AgreementStatus = (typeof AGREEMENT_STATUSES)[number];

export const INVOICE_APPROVAL_STATUSES = ["PENDING", "APPROVED", "REJECTED"] as const;
export type InvoiceApprovalStatus = (typeof INVOICE_APPROVAL_STATUSES)[number];

export const INVOICE_PAYMENT_STATUSES = ["UNPAID", "PARTIALLY_PAID", "PAID", "CANCELLED"] as const;
export type InvoicePaymentStatus = (typeof INVOICE_PAYMENT_STATUSES)[number];

export const VENDOR_PAYMENT_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "APPROVED",
  "SCHEDULED",
  "PARTIALLY_PAID",
  "PAID",
  "OVERDUE",
  "ON_HOLD",
  "CANCELLED",
] as const;
export type VendorPaymentStatus = (typeof VENDOR_PAYMENT_STATUSES)[number];

export const PAYMENT_EVENT_TYPES = [
  "DUE_REMINDER",
  "OVERDUE_ESCALATION_HR",
  "OVERDUE_ESCALATION_ADMIN",
  "DUE_DATE_OVERRIDE",
  "STATUS_CHANGE",
  "ACKNOWLEDGED",
  "RESOLVED",
] as const;
export type PaymentEventType = (typeof PAYMENT_EVENT_TYPES)[number];

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date format.");
const currencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Expected 3-letter ISO currency code.");
const moneySchema = z
  .string()
  .trim()
  .regex(/^\d+(\.\d{1,2})?$/, "Expected non-negative decimal string with up to 2 decimal places.");

export const vendorPaymentPolicySchema = z
  .object({
    reminderDaysBefore: z.array(z.number().int().min(0).max(90)).default([7, 3, 1, 0]),
    overdueEscalationHrDays: z.number().int().min(1).max(90).default(1),
    overdueEscalationAdminDays: z.number().int().min(1).max(180).default(7),
    skipWeekends: z.boolean().default(true),
    holidays: z.array(isoDateSchema).max(100).default([]),
    timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
  })
  .strict();

export const createVendorSchema = z
  .object({
    legalName: z.string().trim().min(2).max(200),
    vendorType: z.enum(VENDOR_TYPES).default("STAFFING"),
    classification: z.string().trim().max(100).optional(),
    primaryContactName: z.string().trim().max(120).optional(),
    primaryContactEmail: z.string().trim().email().max(254).optional(),
    primaryContactPhone: z.string().trim().max(40).optional(),
    addressLine1: z.string().trim().max(250).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    postalCode: z.string().trim().max(30).optional(),
    country: z.string().trim().max(100).default("India"),
    taxId: z.string().trim().max(64).optional(),
    status: z.enum(VENDOR_STATUSES).default("ACTIVE"),
    defaultPaymentTermsType: z.enum(PAYMENT_TERMS_TYPES).default("NET_30"),
    defaultPaymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
    defaultDueDateBasis: z.enum(DUE_DATE_BASES).default("INVOICE_DATE"),
    defaultCurrency: currencySchema.default("INR"),
    agreementStartDate: isoDateSchema.optional(),
    agreementEndDate: isoDateSchema.optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const updateVendorSchema = createVendorSchema
  .partial()
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export const createAgreementSchema = z
  .object({
    agreementReference: z.string().trim().min(2).max(120),
    startDate: isoDateSchema,
    endDate: isoDateSchema.optional(),
    paymentTermsType: z.enum(PAYMENT_TERMS_TYPES).default("NET_30"),
    paymentTermsDays: z.coerce.number().int().min(0).max(365).optional(),
    dueDateBasis: z.enum(DUE_DATE_BASES).default("INVOICE_DATE"),
    currency: currencySchema.default("INR"),
    status: z.enum(AGREEMENT_STATUSES).default("ACTIVE"),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const createInvoiceSchema = z
  .object({
    vendorId: z.string().uuid(),
    invoiceNumber: z.string().trim().min(1).max(120),
    invoiceDate: isoDateSchema,
    receivedDate: isoDateSchema,
    dueDateOverride: isoDateSchema.optional(),
    subtotalAmount: moneySchema,
    taxAmount: moneySchema.default("0.00"),
    currency: currencySchema.default("INR"),
    accountId: z.string().uuid().optional(),
    assignmentId: z.string().uuid().optional(),
    timesheetId: z.string().uuid().optional(),
    comments: z.string().trim().max(2000).optional(),
  })
  .strict();

export const updateInvoiceApprovalSchema = z
  .object({
    approvalStatus: z.enum(["APPROVED", "REJECTED"]),
    comments: z.string().trim().max(2000).optional(),
  })
  .strict();

export const createPaymentSchema = z
  .object({
    vendorId: z.string().uuid(),
    idempotencyKey: z.string().trim().min(4).max(200),
    candidateId: z.string().uuid().optional(),
    accountId: z.string().uuid().optional(),
    jobId: z.string().uuid().optional(),
    assignmentId: z.string().uuid().optional(),
    invoiceId: z.string().uuid().optional(),
    agreementId: z.string().uuid().optional(),
    timesheetId: z.string().uuid().optional(),
    description: z.string().trim().min(2).max(500),
    servicePeriodStart: isoDateSchema.optional(),
    servicePeriodEnd: isoDateSchema.optional(),
    subtotalAmount: moneySchema,
    taxAmount: moneySchema.default("0.00"),
    currency: currencySchema.default("INR"),
    invoiceDate: isoDateSchema.optional(),
    receivedDate: isoDateSchema.optional(),
    termsTypeOverride: z.enum(PAYMENT_TERMS_TYPES).optional(),
    termsDaysOverride: z.coerce.number().int().min(0).max(365).optional(),
    dueDateBasisOverride: z.enum(DUE_DATE_BASES).optional(),
    dueDateOverride: isoDateSchema.optional(),
    dueDateOverrideReason: z.string().trim().max(500).optional(),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const updatePaymentSchema = z
  .object({
    status: z.enum(VENDOR_PAYMENT_STATUSES).optional(),
    dueDateOverride: isoDateSchema.optional(),
    dueDateOverrideReason: z.string().trim().min(3).max(500).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export const recordPaymentTransactionSchema = z
  .object({
    amount: moneySchema,
    currency: currencySchema.default("INR"),
    paymentDate: isoDateSchema,
    transactionReference: z.string().trim().min(2).max(160),
    idempotencyKey: z.string().trim().min(4).max(200),
    notes: z.string().trim().max(1000).optional(),
  })
  .strict();

export const paymentReportsQuerySchema = z.object({
  vendorId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  jobId: z.string().uuid().optional(),
  assignmentId: z.string().uuid().optional(),
  invoiceId: z.string().uuid().optional(),
  status: z.enum(VENDOR_PAYMENT_STATUSES).optional(),
  currency: currencySchema.optional(),
  dueDateFrom: isoDateSchema.optional(),
  dueDateTo: isoDateSchema.optional(),
});

export type VendorPaymentPolicy = z.infer<typeof vendorPaymentPolicySchema>;
export type CreateVendorInput = z.infer<typeof createVendorSchema>;
export type UpdateVendorInput = z.infer<typeof updateVendorSchema>;
export type CreateAgreementInput = z.infer<typeof createAgreementSchema>;
export type CreateInvoiceInput = z.infer<typeof createInvoiceSchema>;
export type UpdateInvoiceApprovalInput = z.infer<typeof updateInvoiceApprovalSchema>;
export type CreatePaymentInput = z.infer<typeof createPaymentSchema>;
export type UpdatePaymentInput = z.infer<typeof updatePaymentSchema>;
export type RecordPaymentTransactionInput = z.infer<typeof recordPaymentTransactionSchema>;
export type PaymentReportsQuery = z.infer<typeof paymentReportsQuerySchema>;
