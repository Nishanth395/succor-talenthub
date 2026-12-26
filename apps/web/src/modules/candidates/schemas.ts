import { z } from "zod";
import { EXPERIENCE_BANDS, type ExperienceBand } from "@/modules/candidates/experience-bands";

export { EXPERIENCE_BANDS, type ExperienceBand };

export const CANDIDATE_STATUSES = ["ACTIVE", "DO_NOT_CONTACT", "PLACED", "ARCHIVED"] as const;
export type CandidateStatus = (typeof CANDIDATE_STATUSES)[number];

export const EMPLOYMENT_PREFERENCES = ["C2C", "W2", "FULL_TIME", "1099"] as const;
export type EmploymentPreference = (typeof EMPLOYMENT_PREFERENCES)[number];

export const AVAILABILITY_STATUSES = [
  "IMMEDIATE",
  "WITHIN_15_DAYS",
  "WITHIN_30_DAYS",
  "WITHIN_60_DAYS",
  "NOT_AVAILABLE",
  "UNKNOWN",
] as const;
export type AvailabilityStatus = (typeof AVAILABILITY_STATUSES)[number];

export const SUITABILITY_STATUSES = ["UNREVIEWED", "SUITABLE", "UNSUITABLE", "HOLD"] as const;
export type SuitabilityStatus = (typeof SUITABILITY_STATUSES)[number];

export const CANDIDATE_SCOPES = ["ALL", "MY_CANDIDATES", "MY_UPLOADS"] as const;
export type CandidateScope = (typeof CANDIDATE_SCOPES)[number];

export const NOTE_VISIBILITIES = ["TEAM", "MANAGER_ONLY", "HR_ONLY"] as const;
export type NoteVisibility = (typeof NOTE_VISIBILITIES)[number];

const isoDateSchema = z
  .string()
  .trim()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Date must be in YYYY-MM-DD format.");

const employmentPreferencesSchema = z
  .array(z.enum(EMPLOYMENT_PREFERENCES))
  .max(20)
  .transform((arr) => Array.from(new Set(arr)));

const phoneSchema = z
  .string()
  .trim()
  .regex(/^\+[1-9]\d{6,14}$/, "Phone must be in E.164 format (e.g., +919876543210).");

const safeUrlSchema = z
  .string()
  .trim()
  .url()
  .refine(
    (val) => val.startsWith("https://") || val.startsWith("http://"),
    "LinkedIn URL must use http(s).",
  );

export const createCandidateSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160),
    primaryEmail: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase())
      .optional(),
    phoneE164: phoneSchema.optional(),
    locationCity: z.string().trim().max(100).optional(),
    locationCountry: z.string().trim().max(100).optional(),
    currentTitle: z.string().trim().max(160).optional(),
    currentCompany: z.string().trim().max(160).optional(),
    totalExperienceYears: z.number().min(0).max(60).optional(),
    noticePeriodDays: z.number().int().min(0).max(365).optional(),
    expectedCompensation: z.number().min(0).max(1_000_000_000).optional(),
    compensationCurrency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/, "Currency must be a 3-letter ISO code (e.g., INR, USD).")
      .optional(),
    workAuthorization: z.string().trim().max(120).optional(),
    employmentPreferences: employmentPreferencesSchema.optional(),
    availabilityDate: isoDateSchema.optional(),
    availabilityStatus: z.enum(AVAILABILITY_STATUSES).optional(),
    isBench: z.boolean().optional(),
    benchStartDate: isoDateSchema.optional(),
    benchNotes: z.string().trim().max(2000).optional(),
    linkedinUrl: safeUrlSchema.optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  })
  .strict();

export const updateCandidateSchema = z
  .object({
    fullName: z.string().trim().min(2).max(160).optional(),
    primaryEmail: z
      .string()
      .trim()
      .email()
      .max(254)
      .transform((v) => v.toLowerCase())
      .nullable()
      .optional(),
    phoneE164: phoneSchema.nullable().optional(),
    locationCity: z.string().trim().max(100).nullable().optional(),
    locationCountry: z.string().trim().max(100).nullable().optional(),
    currentTitle: z.string().trim().max(160).nullable().optional(),
    currentCompany: z.string().trim().max(160).nullable().optional(),
    totalExperienceYears: z.number().min(0).max(60).nullable().optional(),
    noticePeriodDays: z.number().int().min(0).max(365).nullable().optional(),
    expectedCompensation: z.number().min(0).max(1_000_000_000).nullable().optional(),
    compensationCurrency: z
      .string()
      .trim()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    workAuthorization: z.string().trim().max(120).nullable().optional(),
    employmentPreferences: employmentPreferencesSchema.optional(),
    availabilityDate: isoDateSchema.nullable().optional(),
    availabilityStatus: z.enum(AVAILABILITY_STATUSES).optional(),
    isBench: z.boolean().optional(),
    benchStartDate: isoDateSchema.nullable().optional(),
    benchNotes: z.string().trim().max(2000).nullable().optional(),
    linkedinUrl: safeUrlSchema.nullable().optional(),
    status: z.enum(CANDIDATE_STATUSES).optional(),
    skills: z.array(z.string().trim().min(1).max(60)).max(50).optional(),
  })
  .strict()
  .refine((data) => Object.keys(data).length > 0, "At least one field must be provided.");

const csvSkillsSchema = z
  .string()
  .trim()
  .max(400)
  .transform((val) =>
    Array.from(
      new Set(
        val
          .split(",")
          .map((s) => s.trim())
          .filter(Boolean),
      ),
    ).slice(0, 20),
  );

const csvEmploymentPreferencesSchema = z
  .string()
  .trim()
  .max(100)
  .transform((val) =>
    Array.from(
      new Set(
        val
          .split(",")
          .map((s) => s.trim().toUpperCase())
          .filter(Boolean),
      ),
    ),
  )
  .pipe(z.array(z.enum(EMPLOYMENT_PREFERENCES)));

export const listCandidatesQuerySchema = z
  .object({
    q: z.string().trim().max(160).optional(),
    status: z.enum(CANDIDATE_STATUSES).optional(),
    skills: csvSkillsSchema.optional(),
    minExperience: z.coerce.number().min(0).max(60).optional(),
    maxExperience: z.coerce.number().min(0).max(60).optional(),
    experienceBand: z.enum(EXPERIENCE_BANDS).optional(),
    employmentPreferences: csvEmploymentPreferencesSchema.optional(),
    availabilityStatus: z.enum(AVAILABILITY_STATUSES).optional(),
    isBench: z.enum(["true", "false"]).optional(),
    suitabilityStatus: z.enum(SUITABILITY_STATUSES).optional(),
    scope: z.enum(CANDIDATE_SCOPES).optional(),
    createdBy: z.string().uuid().optional(),
    uploadedBy: z.string().uuid().optional(),
    limit: z.coerce.number().int().min(1).max(100).default(25),
    cursor: z.string().trim().max(256).optional(),
  })
  .refine(
    (d) =>
      d.minExperience === undefined ||
      d.maxExperience === undefined ||
      d.minExperience <= d.maxExperience,
    { message: "minExperience cannot exceed maxExperience.", path: ["minExperience"] },
  );

export const createCandidateNoteSchema = z
  .object({
    visibility: z.enum(NOTE_VISIBILITIES).default("TEAM"),
    body: z.string().trim().min(1).max(4000),
  })
  .strict();

export const duplicateCheckSchema = z
  .object({
    primaryEmail: z
      .string()
      .trim()
      .email()
      .transform((v) => v.toLowerCase())
      .optional(),
    phoneE164: phoneSchema.optional(),
    sha256Hash: z
      .string()
      .trim()
      .regex(/^[a-f0-9]{64}$/i, "SHA-256 hash must be 64 hex characters.")
      .transform((v) => v.toLowerCase())
      .optional(),
  })
  .strict()
  .refine(
    (d) => Boolean(d.primaryEmail || d.phoneE164 || d.sha256Hash),
    "Provide at least one of primaryEmail, phoneE164, or sha256Hash.",
  );

export const mergeCandidatesSchema = z
  .object({
    sourceCandidateId: z.string().uuid(),
    targetCandidateId: z.string().uuid(),
    reason: z.string().trim().min(5).max(500),
  })
  .strict()
  .refine(
    (d) => d.sourceCandidateId !== d.targetCandidateId,
    "Source and target candidates must be different.",
  );

export type CreateCandidateInput = z.infer<typeof createCandidateSchema>;
export type UpdateCandidateInput = z.infer<typeof updateCandidateSchema>;
export type ListCandidatesQuery = z.infer<typeof listCandidatesQuerySchema>;
export type CreateCandidateNoteInput = z.infer<typeof createCandidateNoteSchema>;
export type DuplicateCheckInput = z.infer<typeof duplicateCheckSchema>;
export type MergeCandidatesInput = z.infer<typeof mergeCandidatesSchema>;
