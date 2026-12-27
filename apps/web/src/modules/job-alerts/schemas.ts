import { z } from "zod";

export const ALERT_STATUSES = ["PENDING", "SENT_IN_APP", "REVIEWED", "DISMISSED"] as const;
export type JobAlertStatus = (typeof ALERT_STATUSES)[number];

export const INTAKE_SOURCE_TYPES = [
  "MANUAL",
  "PASTE",
  "API",
  "OAUTH_EMAIL",
  "PORTAL_FEED",
] as const;
export type IntakeSourceType = (typeof INTAKE_SOURCE_TYPES)[number];

export const INTAKE_STATUSES = ["PENDING_REVIEW", "APPROVED", "REJECTED", "DUPLICATE"] as const;
export type IntakeStatus = (typeof INTAKE_STATUSES)[number];

export const jobAlertPolicySchema = z
  .object({
    minScoreThreshold: z.number().min(0).max(100).default(60),
    minCoverageThreshold: z.number().min(0).max(100).default(30),
    maxMatchesPerJob: z.number().int().min(1).max(50).default(10),
    notifyUnassignedManager: z.boolean().default(true),
    timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
  })
  .strict();

export const createRequirementIntakeSchema = z
  .object({
    sourceType: z.enum(["MANUAL", "PASTE", "API"]).default("PASTE"),
    sourceMessageId: z.string().trim().max(255).optional(),
    senderEmail: z.string().trim().email().max(254).optional(),
    accountId: z.string().uuid().optional(),
    rawText: z.string().trim().min(10).max(20000),
    titleOverride: z.string().trim().min(2).max(200).optional(),
    skillsOverride: z.array(z.string().trim().min(1).max(60)).max(40).optional(),
    locationOverride: z.string().trim().max(120).optional(),
    minExpOverride: z.coerce.number().min(0).max(50).optional(),
    maxExpOverride: z.coerce.number().min(0).max(60).optional(),
    workModeOverride: z.enum(["ONSITE", "HYBRID", "REMOTE"]).optional(),
    employmentTypeOverride: z.enum(["FULL_TIME", "CONTRACT", "C2C", "W2"]).optional(),
  })
  .strict();

export const intakeDecisionSchema = z
  .object({
    decision: z.enum(["APPROVED", "REJECTED", "DUPLICATE"]),
    accountId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(200).optional(),
    duplicateOfJobId: z.string().uuid().optional(),
    reviewNotes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const reviewJobAlertSchema = z
  .object({
    status: z.enum(["REVIEWED", "DISMISSED"]),
    dismissReason: z.string().trim().max(500).optional(),
  })
  .strict();

export type JobAlertPolicy = z.infer<typeof jobAlertPolicySchema>;
export type CreateRequirementIntakeInput = z.infer<typeof createRequirementIntakeSchema>;
export type IntakeDecisionInput = z.infer<typeof intakeDecisionSchema>;
export type ReviewJobAlertInput = z.infer<typeof reviewJobAlertSchema>;
