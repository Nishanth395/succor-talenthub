import { z } from "zod";

export const ACCOUNT_STATUSES = ["PROSPECT", "ACTIVE", "ON_HOLD", "INACTIVE"] as const;
export type AccountStatus = (typeof ACCOUNT_STATUSES)[number];

export const MEMBERSHIP_ROLES = ["ACCOUNT_OWNER", "ACCOUNT_MANAGER", "DELIVERY_PARTNER"] as const;
export type MembershipRole = (typeof MEMBERSHIP_ROLES)[number];

export const createAccountSchema = z.object({
  name: z.string().trim().min(2).max(160),
  industry: z.string().trim().max(100).optional(),
  website: z
    .string()
    .trim()
    .url()
    .refine((u) => u.startsWith("https://") || u.startsWith("http://"), "Use http or https URL.")
    .max(300)
    .optional(),
  status: z.enum(ACCOUNT_STATUSES).default("ACTIVE"),
  primaryOwnerId: z.string().uuid().optional(),
});

export type CreateAccountInput = z.infer<typeof createAccountSchema>;

export const updateAccountSchema = z
  .object({
    name: z.string().trim().min(2).max(160).optional(),
    industry: z.string().trim().max(100).nullable().optional(),
    website: z
      .string()
      .trim()
      .url()
      .refine((u) => u.startsWith("https://") || u.startsWith("http://"), "Use http or https URL.")
      .max(300)
      .nullable()
      .optional(),
    status: z.enum(ACCOUNT_STATUSES).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export type UpdateAccountInput = z.infer<typeof updateAccountSchema>;

export const listAccountsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  status: z.enum(ACCOUNT_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(500).optional(),
});

export type ListAccountsQuery = z.infer<typeof listAccountsQuerySchema>;

export const createAccountContactSchema = z.object({
  fullName: z.string().trim().min(2).max(140),
  email: z.string().trim().email().max(254).optional(),
  phoneE164: z
    .string()
    .trim()
    .regex(/^\+?[0-9]{7,15}$/, "Enter a valid phone number.")
    .optional(),
  title: z.string().trim().max(120).optional(),
  isPrimary: z.boolean().default(false),
});

export type CreateAccountContactInput = z.infer<typeof createAccountContactSchema>;

export const addMembershipSchema = z
  .object({
    userId: z.string().uuid(),
    membershipRole: z.enum(MEMBERSHIP_ROLES).default("ACCOUNT_MANAGER"),
    canViewCommercial: z.boolean().default(false),
    canEditCommercial: z.boolean().default(false),
  })
  .refine(
    (v) => !v.canEditCommercial || v.canViewCommercial,
    "canEditCommercial requires canViewCommercial to be true.",
  );

export type AddMembershipInput = z.infer<typeof addMembershipSchema>;

export const upsertCommercialTermsSchema = z
  .object({
    currency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code (e.g., INR, USD)."),
    defaultBillRateMin: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    defaultBillRateMax: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    paymentTermsDays: z.coerce.number().int().min(0).max(365).nullable().optional(),
    markupPercent: z.coerce.number().min(0).max(500).nullable().optional(),
    contractReference: z.string().trim().max(120).nullable().optional(),
    effectiveFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format."),
    effectiveTo: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format.")
      .nullable()
      .optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine(
    (v) =>
      v.defaultBillRateMin == null ||
      v.defaultBillRateMax == null ||
      v.defaultBillRateMax >= v.defaultBillRateMin,
    "defaultBillRateMax must be greater than or equal to defaultBillRateMin.",
  )
  .refine(
    (v) => !v.effectiveTo || v.effectiveTo >= v.effectiveFrom,
    "effectiveTo must be on or after effectiveFrom.",
  );

export type UpsertCommercialTermsInput = z.infer<typeof upsertCommercialTermsSchema>;
