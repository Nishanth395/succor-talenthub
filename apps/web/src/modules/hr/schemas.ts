import { z } from "zod";

export const OFFER_STATUSES = [
  "DRAFT",
  "PENDING_APPROVAL",
  "EXTENDED",
  "ACCEPTED",
  "DECLINED",
  "WITHDRAWN",
  "EXPIRED",
] as const;
export type OfferStatus = (typeof OFFER_STATUSES)[number];

export const ONBOARDING_STATUSES = ["PRE_BOARDING", "IN_PROGRESS", "COMPLETED", "NO_SHOW"] as const;
export type OnboardingStatus = (typeof ONBOARDING_STATUSES)[number];

export const createOfferSchema = z.object({
  submissionId: z.string().uuid(),
  currency: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[A-Z]{3}$/, "Use a 3-letter ISO currency code.")
    .default("INR"),
  baseCompensation: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
  compensationDetails: z.record(z.string(), z.unknown()).default({}),
  startDate: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD format.")
    .nullable()
    .optional(),
  notes: z.string().trim().max(2000).optional(),
});

export type CreateOfferInput = z.infer<typeof createOfferSchema>;

export const updateOfferSchema = z
  .object({
    status: z.enum(OFFER_STATUSES).optional(),
    baseCompensation: z.coerce.number().min(0).max(100_000_000).nullable().optional(),
    startDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export type UpdateOfferInput = z.infer<typeof updateOfferSchema>;

export const createOnboardingSchema = z.object({
  offerId: z.string().uuid(),
  hrOwnerId: z.string().uuid().optional(),
  checklist: z
    .array(
      z.object({
        item: z.string().trim().min(1).max(200),
        completed: z.boolean().default(false),
      }),
    )
    .max(50)
    .default([
      { item: "Identity & background verification", completed: false },
      { item: "Signed offer & NDA collected", completed: false },
      { item: "Laptop & workspace accounts provisioned", completed: false },
    ]),
  notes: z.string().trim().max(2000).optional(),
});

export type CreateOnboardingInput = z.infer<typeof createOnboardingSchema>;

export const updateOnboardingSchema = z
  .object({
    status: z.enum(ONBOARDING_STATUSES).optional(),
    checklist: z
      .array(
        z.object({
          item: z.string().trim().min(1).max(200),
          completed: z.boolean(),
        }),
      )
      .max(50)
      .optional(),
    joinedAt: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export type UpdateOnboardingInput = z.infer<typeof updateOnboardingSchema>;
