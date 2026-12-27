import { z } from "zod";

export const CONFIRMATION_STATUSES = [
  "PENDING",
  "CONFIRMED",
  "DECLINED",
  "NO_RESPONSE",
  "EXPIRED",
  "CANCELLED",
] as const;
export type ConfirmationStatus = (typeof CONFIRMATION_STATUSES)[number];

export const RESPONSE_SOURCES = ["LINK", "RECRUITER", "SYSTEM"] as const;
export type ResponseSource = (typeof RESPONSE_SOURCES)[number];

export const DEFAULT_REMINDER_LEAD_MINUTES = 30;
export const DEFAULT_TOKEN_TTL_HOURS = 48;

export const createConfirmationRequestSchema = z
  .object({
    reminderLeadMinutes: z.number().int().min(5).max(1440).default(DEFAULT_REMINDER_LEAD_MINUTES),
    tokenTtlHours: z.number().int().min(1).max(168).default(DEFAULT_TOKEN_TTL_HOURS),
  })
  .strict();

export const respondConfirmationSchema = z
  .object({
    token: z.string().trim().min(20).max(128),
    decision: z.enum(["CONFIRMED", "DECLINED"]),
    declineReason: z.string().trim().max(500).optional(),
  })
  .strict();

export type CreateConfirmationRequestInput = z.infer<typeof createConfirmationRequestSchema>;
export type RespondConfirmationInput = z.infer<typeof respondConfirmationSchema>;
