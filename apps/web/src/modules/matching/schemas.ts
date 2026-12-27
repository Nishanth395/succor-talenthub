import { z } from "zod";
import {
  AVAILABILITY_STATUSES,
  EMPLOYMENT_PREFERENCES,
  EXPERIENCE_BANDS,
} from "@/modules/candidates/schemas";
import { DEFAULT_MATCHING_WEIGHTS } from "@/modules/matching/scoring";

export const MATCH_REVIEW_STATUSES = [
  "PENDING_REVIEW",
  "RELEVANT",
  "HOLD",
  "NOT_A_FIT",
  "NEEDS_INFO",
] as const;
export type MatchReviewStatus = (typeof MATCH_REVIEW_STATUSES)[number];

const matchingWeightsBaseSchema = z
  .object({
    requiredSkills: z.number().min(0).max(1),
    preferredSkills: z.number().min(0).max(1),
    relevantExperience: z.number().min(0).max(1),
    titleRelevance: z.number().min(0).max(1),
    employmentPreference: z.number().min(0).max(1),
    availability: z.number().min(0).max(1),
    location: z.number().min(0).max(1),
  })
  .strict();

export const matchingWeightsSchema = matchingWeightsBaseSchema.refine(
  (w) =>
    w.requiredSkills +
      w.preferredSkills +
      w.relevantExperience +
      w.titleRelevance +
      w.employmentPreference +
      w.availability +
      w.location >
    0,
  "At least one matching weight must be greater than zero.",
);

export const booleanGenerateSchema = z
  .object({
    action: z.enum(["generate", "validate"]).default("generate"),
    query: z.string().max(2000).optional(),
    jobTitle: z.string().trim().max(160).optional(),
    alternativeTitles: z.array(z.string().trim().max(120)).max(15).optional(),
    requiredSkills: z.array(z.string().trim().max(80)).max(30).optional(),
    preferredSkills: z.array(z.string().trim().max(80)).max(30).optional(),
    technologies: z.array(z.string().trim().max(80)).max(30).optional(),
    excludedTerms: z.array(z.string().trim().max(80)).max(20).optional(),
    minExperienceYears: z.number().min(0).max(60).nullable().optional(),
    maxExperienceYears: z.number().min(0).max(60).nullable().optional(),
    location: z.string().trim().max(120).optional(),
    employmentPreferences: z.array(z.enum(EMPLOYMENT_PREFERENCES)).max(10).optional(),
    originalRequirement: z.string().trim().max(5000).optional(),
  })
  .strict();

const csvList = z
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

const csvPrefs = z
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

export const resourceSearchQuerySchema = z
  .object({
    q: z.string().trim().max(160).optional(),
    booleanQuery: z.string().trim().max(2000).optional(),
    primaryTech: z.string().trim().max(80).optional(),
    secondaryTech: csvList.optional(),
    minExperience: z.coerce.number().min(0).max(60).optional(),
    maxExperience: z.coerce.number().min(0).max(60).optional(),
    experienceBand: z.enum(EXPERIENCE_BANDS).optional(),
    employmentPreferences: csvPrefs.optional(),
    availabilityStatus: z.enum(AVAILABILITY_STATUSES).optional(),
    isBench: z.enum(["true", "false"]).optional(),
    location: z.string().trim().max(120).optional(),
    sortBy: z.enum(["EXPERIENCE", "UPDATED", "NAME"]).default("UPDATED"),
    limit: z.coerce.number().int().min(1).max(100).default(30),
  })
  .refine(
    (d) =>
      d.minExperience === undefined ||
      d.maxExperience === undefined ||
      d.minExperience <= d.maxExperience,
    { message: "minExperience cannot exceed maxExperience.", path: ["minExperience"] },
  );

export const matchCandidatesRequestSchema = z
  .object({
    jobId: z.string().uuid().optional(),
    title: z.string().trim().min(2).max(160).optional(),
    jobDescription: z.string().trim().max(20_000).optional(),
    requiredSkills: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    preferredSkills: z.array(z.string().trim().min(1).max(80)).max(40).optional(),
    minExperienceYears: z.number().min(0).max(60).nullable().optional(),
    maxExperienceYears: z.number().min(0).max(60).nullable().optional(),
    workMode: z.enum(["ONSITE", "HYBRID", "REMOTE"]).nullable().optional(),
    employmentType: z.enum(["FULL_TIME", "CONTRACT", "CONTRACT_TO_HIRE"]).nullable().optional(),
    locationCity: z.string().trim().max(100).nullable().optional(),
    locationCountry: z.string().trim().max(100).nullable().optional(),
    benchOnly: z.boolean().default(false),
    candidateIds: z.array(z.string().uuid()).max(50).optional(),
    weights: matchingWeightsBaseSchema.partial().optional(),
    includeAiExplanation: z.boolean().default(false),
    limit: z.number().int().min(1).max(100).default(25),
  })
  .strict()
  .superRefine((d, ctx) => {
    if (!d.jobId && !d.title && !(d.requiredSkills && d.requiredSkills.length > 0)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Provide a jobId or job title / required skills to evaluate matches.",
      });
    }
    if (d.weights) {
      const merged = {
        ...DEFAULT_MATCHING_WEIGHTS,
        ...Object.fromEntries(Object.entries(d.weights).filter(([, v]) => v !== undefined)),
      };
      const sum = Object.values(merged).reduce((acc, v) => acc + v, 0);
      if (!Number.isFinite(sum) || sum <= 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["weights"],
          message:
            "Effective matching weights (after merging defaults) must sum to greater than zero.",
        });
      }
    }
  });

export const createMatchReviewSchema = z
  .object({
    jobId: z.string().uuid().nullable().optional(),
    candidateId: z.string().uuid(),
    resumeVersionId: z.string().uuid().nullable().optional(),
    overallScore: z.number().min(0).max(100).nullable().optional(),
    evaluabilityCoverage: z.number().min(0).max(100).default(0),
    scoringWeights: z.record(z.string(), z.number()).default({}),
    scoreBreakdown: z.record(z.string(), z.unknown()).default({}),
    reviewStatus: z.enum(MATCH_REVIEW_STATUSES),
    reviewerNotes: z.string().trim().max(2000).nullable().optional(),
    explanationSource: z.enum(["DETERMINISTIC", "AI_ASSISTED"]).default("DETERMINISTIC"),
  })
  .strict();

export type ResourceSearchQuery = z.infer<typeof resourceSearchQuerySchema>;
export type MatchCandidatesRequest = z.infer<typeof matchCandidatesRequestSchema>;
export type CreateMatchReviewInput = z.infer<typeof createMatchReviewSchema>;
