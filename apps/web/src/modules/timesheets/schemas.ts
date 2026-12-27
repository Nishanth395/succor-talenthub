import { z } from "zod";

export const TIMESHEET_STATUSES = [
  "DRAFT",
  "SUBMITTED",
  "RECRUITER_REVIEW",
  "MANAGER_REVIEW",
  "HR_APPROVAL",
  "APPROVED",
  "REJECTED",
  "REVISION_REQUESTED",
] as const;
export type TimesheetStatus = (typeof TIMESHEET_STATUSES)[number];

export const ENTRY_TYPES = ["WORK", "LEAVE", "HOLIDAY", "OVERTIME"] as const;
export type TimesheetEntryType = (typeof ENTRY_TYPES)[number];

export const WORKING_DAY_CODES = ["MON", "TUE", "WED", "THU", "FRI", "SAT", "SUN"] as const;
export type WorkingDayCode = (typeof WORKING_DAY_CODES)[number];

export const TIMESHEET_REVIEW_ACTIONS = [
  "SUBMIT",
  "RESUBMIT",
  "RECRUITER_REVIEW",
  "MANAGER_REVIEW",
  "HR_APPROVAL",
  "APPROVE",
  "REJECT",
  "REQUEST_REVISION",
  "ADMIN_CORRECTION",
] as const;
export type TimesheetReviewAction = (typeof TIMESHEET_REVIEW_ACTIONS)[number];

export const REMINDER_TYPES = [
  "MONDAY_REMINDER",
  "MISSING_TIMESHEET",
  "OVERDUE_ESCALATION_RECRUITER",
  "OVERDUE_ESCALATION_MANAGER",
  "OVERDUE_APPROVAL_HR",
] as const;
export type TimesheetReminderType = (typeof REMINDER_TYPES)[number];

export const REMINDER_RECIPIENT_TYPES = [
  "CANDIDATE",
  "RECRUITER",
  "MANAGER",
  "HR",
  "ACCOUNT_TEAM",
] as const;
export type TimesheetRecipientType = (typeof REMINDER_RECIPIENT_TYPES)[number];

export const REMINDER_DELIVERY_STATUSES = [
  "PENDING",
  "SIMULATED",
  "SENT",
  "FAILED",
  "SKIPPED",
] as const;
export type TimesheetReminderDeliveryStatus = (typeof REMINDER_DELIVERY_STATUSES)[number];

const isoDateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected YYYY-MM-DD date format.");

export const timesheetEntryInputSchema = z
  .object({
    entryDate: isoDateSchema,
    entryType: z.enum(ENTRY_TYPES).default("WORK"),
    hours: z.coerce.number().finite().min(0).max(24),
    description: z.string().trim().max(500).optional(),
  })
  .strict();

export const timesheetPolicySchema = z
  .object({
    defaultWeeklyHours: z.coerce.number().finite().gt(0).max(168).default(40),
    workingDays: z
      .array(z.enum(WORKING_DAY_CODES))
      .min(1)
      .max(7)
      .default(["MON", "TUE", "WED", "THU", "FRI"]),
    reminderCron: z.string().trim().min(5).max(64).default("0 9 * * 1"),
    timezone: z.string().trim().min(2).max(64).default("Asia/Kolkata"),
    overdueSubmissionDays: z.coerce.number().int().min(1).max(14).default(2),
    overdueApprovalDays: z.coerce.number().int().min(1).max(30).default(3),
  })
  .strict();

export const createTimesheetSchema = z
  .object({
    assignmentId: z.string().uuid(),
    periodStart: isoDateSchema,
    periodEnd: isoDateSchema.optional(),
    expectedWeeklyHours: z.coerce.number().finite().gt(0).max(168).optional(),
    workingDays: z.array(z.enum(WORKING_DAY_CODES)).min(1).max(7).optional(),
    notes: z.string().trim().max(2000).optional(),
    entries: z.array(timesheetEntryInputSchema).max(28).default([]),
    generateSubmissionLink: z.boolean().default(false),
  })
  .strict();

export const updateTimesheetSchema = z
  .object({
    expectedWeeklyHours: z.coerce.number().finite().gt(0).max(168).optional(),
    workingDays: z.array(z.enum(WORKING_DAY_CODES)).min(1).max(7).optional(),
    notes: z.string().trim().max(2000).nullable().optional(),
    entries: z.array(timesheetEntryInputSchema).max(28).optional(),
  })
  .strict()
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export const submitTimesheetSchema = z
  .object({
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const reviewTimesheetSchema = z
  .object({
    stage: z.enum(["RECRUITER_REVIEW", "MANAGER_REVIEW", "HR_APPROVAL"]),
    comments: z.string().trim().max(2000).optional(),
  })
  .strict();

export const approveTimesheetSchema = z
  .object({
    comments: z.string().trim().max(2000).optional(),
  })
  .strict();

export const requestRevisionSchema = z
  .object({
    mode: z
      .enum(["REVISION_REQUESTED", "REJECTED", "ADMIN_CORRECTION"])
      .default("REVISION_REQUESTED"),
    reason: z.string().trim().min(3).max(2000),
  })
  .strict();

export const publicTimesheetSubmitSchema = z
  .object({
    token: z.string().trim().min(20).max(128),
    entries: z.array(timesheetEntryInputSchema).min(1).max(28),
    notes: z.string().trim().max(2000).optional(),
  })
  .strict();

export const listTimesheetsQuerySchema = z.object({
  status: z.enum(TIMESHEET_STATUSES).optional(),
  periodStart: isoDateSchema.optional(),
  periodEnd: isoDateSchema.optional(),
  candidateId: z.string().uuid().optional(),
  accountId: z.string().uuid().optional(),
  assignmentId: z.string().uuid().optional(),
  overdueOnly: z.enum(["true", "false"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export const timesheetReportsQuerySchema = z.object({
  periodStart: isoDateSchema.optional(),
  periodEnd: isoDateSchema.optional(),
  accountId: z.string().uuid().optional(),
  recruiterUserId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  assignmentId: z.string().uuid().optional(),
  status: z.enum(TIMESHEET_STATUSES).optional(),
});

export type TimesheetPolicy = z.infer<typeof timesheetPolicySchema>;
export type TimesheetEntryInput = z.infer<typeof timesheetEntryInputSchema>;
export type CreateTimesheetInput = z.infer<typeof createTimesheetSchema>;
export type UpdateTimesheetInput = z.infer<typeof updateTimesheetSchema>;
export type SubmitTimesheetInput = z.infer<typeof submitTimesheetSchema>;
export type ReviewTimesheetInput = z.infer<typeof reviewTimesheetSchema>;
export type ApproveTimesheetInput = z.infer<typeof approveTimesheetSchema>;
export type RequestRevisionInput = z.infer<typeof requestRevisionSchema>;
export type PublicTimesheetSubmitInput = z.infer<typeof publicTimesheetSubmitSchema>;
export type ListTimesheetsQuery = z.infer<typeof listTimesheetsQuerySchema>;
export type TimesheetReportsQuery = z.infer<typeof timesheetReportsQuerySchema>;
