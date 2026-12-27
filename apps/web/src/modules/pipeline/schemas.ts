import { z } from "zod";

export const PIPELINE_STAGES = [
  "SOURCED",
  "SCREENING",
  "SUBMITTED_TO_CLIENT",
  "INTERVIEW",
  "OFFER",
  "HIRED",
  "REJECTED",
  "WITHDRAWN",
] as const;

export type PipelineStageCode = (typeof PIPELINE_STAGES)[number];

export const TERMINAL_STAGES: ReadonlySet<PipelineStageCode> = new Set<PipelineStageCode>([
  "HIRED",
  "REJECTED",
  "WITHDRAWN",
]);

export const INTERVIEW_TYPES = [
  "PHONE",
  "VIDEO",
  "ONSITE",
  "TECHNICAL",
  "CLIENT",
  "HR",
  "CLIENT_DEMO",
] as const;
export type InterviewType = (typeof INTERVIEW_TYPES)[number];

export const INTERVIEW_OUTCOMES = ["PENDING", "PASS", "FAIL", "NO_SHOW", "CANCELLED"] as const;
export type InterviewOutcome = (typeof INTERVIEW_OUTCOMES)[number];

export const createSubmissionSchema = z.object({
  candidateId: z.string().uuid(),
  resumeVersionId: z.string().uuid().optional(),
  initialStage: z.enum(["SOURCED", "SCREENING", "SUBMITTED_TO_CLIENT"]).default("SOURCED"),
  submissionNotes: z.string().trim().max(2000).optional(),
});

export type CreateSubmissionInput = z.infer<typeof createSubmissionSchema>;

export const transitionStageSchema = z.object({
  toStage: z.enum(PIPELINE_STAGES),
  reason: z.string().trim().max(1000).optional(),
  clientFeedback: z.string().trim().max(2000).optional(),
  rejectionReason: z.string().trim().max(500).optional(),
});

export type TransitionStageInput = z.infer<typeof transitionStageSchema>;

export const createInterviewSchema = z.object({
  interviewType: z.enum(INTERVIEW_TYPES),
  scheduledAt: z.string().datetime({ offset: true }),
  durationMinutes: z.coerce.number().int().min(15).max(480).default(45),
  interviewerInfo: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(120),
        email: z.string().trim().email().max(254).optional(),
        role: z.string().trim().max(100).optional(),
      }),
    )
    .max(20)
    .default([]),
  locationOrMeetingUrl: z.string().trim().max(500).optional(),
});

export type CreateInterviewInput = z.infer<typeof createInterviewSchema>;

export const updateInterviewSchema = z
  .object({
    scheduledAt: z.string().datetime({ offset: true }).optional(),
    durationMinutes: z.coerce.number().int().min(15).max(480).optional(),
    locationOrMeetingUrl: z.string().trim().max(500).nullable().optional(),
    outcome: z.enum(INTERVIEW_OUTCOMES).optional(),
    feedback: z.string().trim().max(4000).nullable().optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export type UpdateInterviewInput = z.infer<typeof updateInterviewSchema>;
