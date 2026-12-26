import { z } from "zod";
import { ALLOWED_RESUME_MIME_TYPES, MAX_RESUME_SIZE_BYTES } from "@/lib/storage/gcs";
import { SUITABILITY_STATUSES, type SuitabilityStatus } from "@/modules/candidates/schemas";

export { SUITABILITY_STATUSES, type SuitabilityStatus };

export const RESUME_SOURCE_CHANNELS = [
  "WEB_UPLOAD",
  "EMAIL_GMAIL",
  "EMAIL_M365",
  "BULK_IMPORT",
] as const;
export type ResumeSourceChannel = (typeof RESUME_SOURCE_CHANNELS)[number];

export const RESUME_PARSE_STATUSES = [
  "PENDING_UPLOAD",
  "UPLOADED",
  "PARSING",
  "PROCESSED",
  "FAILED",
] as const;
export type ResumeParseStatus = (typeof RESUME_PARSE_STATUSES)[number];

export const resumeUploadIntentSchema = z
  .object({
    candidateId: z.string().uuid().optional(),
    filename: z.string().trim().min(1).max(255),
    mimeType: z.enum(ALLOWED_RESUME_MIME_TYPES),
    fileSizeBytes: z.number().int().min(1).max(MAX_RESUME_SIZE_BYTES),
    sourceChannel: z.enum(RESUME_SOURCE_CHANNELS).default("WEB_UPLOAD"),
    sourceReferenceId: z.string().trim().max(160).optional(),
  })
  .strict();

export const updateResumeSuitabilitySchema = z
  .object({
    suitabilityStatus: z.enum(SUITABILITY_STATUSES),
    reason: z.string().trim().max(1000).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    if (data.suitabilityStatus === "UNSUITABLE" || data.suitabilityStatus === "HOLD") {
      if (!data.reason || data.reason.trim().length < 3) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["reason"],
          message: "A reason (at least 3 characters) is required for UNSUITABLE or HOLD status.",
        });
      }
    }
  });

export type ResumeUploadIntentInput = z.infer<typeof resumeUploadIntentSchema>;
export type UpdateResumeSuitabilityInput = z.infer<typeof updateResumeSuitabilitySchema>;
