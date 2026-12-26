import { z } from "zod";

export const JOB_STATUSES = ["DRAFT", "OPEN", "ON_HOLD", "FILLED", "CLOSED", "CANCELLED"] as const;
export type JobStatus = (typeof JOB_STATUSES)[number];

export const WORK_MODES = ["ONSITE", "HYBRID", "REMOTE"] as const;
export type WorkMode = (typeof WORK_MODES)[number];

export const EMPLOYMENT_TYPES = ["FULL_TIME", "CONTRACT", "CONTRACT_TO_HIRE"] as const;
export type EmploymentType = (typeof EMPLOYMENT_TYPES)[number];

export const JOB_PRIORITIES = ["LOW", "MEDIUM", "HIGH", "URGENT"] as const;
export type JobPriority = (typeof JOB_PRIORITIES)[number];

export const ASSIGNMENT_ROLES = ["PRIMARY", "SUPPORT"] as const;
export type AssignmentRole = (typeof ASSIGNMENT_ROLES)[number];

export const createJobSchema = z
  .object({
    accountId: z.string().uuid(),
    hiringContactId: z.string().uuid().nullable().optional(),
    title: z.string().trim().min(2).max(160),
    description: z.string().trim().min(10).max(20_000),
    locationCity: z.string().trim().max(100).optional(),
    locationCountry: z.string().trim().max(100).optional(),
    workMode: z.enum(WORK_MODES).default("HYBRID"),
    employmentType: z.enum(EMPLOYMENT_TYPES).default("FULL_TIME"),
    openingsCount: z.coerce.number().int().min(1).max(500).default(1),
    minExperienceYears: z.coerce.number().min(0).max(60).nullable().optional(),
    maxExperienceYears: z.coerce.number().min(0).max(60).nullable().optional(),
    billRateMin: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    billRateMax: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    rateCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/, "Use 3-letter ISO currency code.")
      .nullable()
      .optional(),
    priority: z.enum(JOB_PRIORITIES).default("MEDIUM"),
    status: z.enum(JOB_STATUSES).default("OPEN"),
    targetStartDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD date format.")
      .nullable()
      .optional(),
    skills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .refine(
    (v) =>
      v.minExperienceYears == null ||
      v.maxExperienceYears == null ||
      v.maxExperienceYears >= v.minExperienceYears,
    "maxExperienceYears must be >= minExperienceYears.",
  )
  .refine(
    (v) => v.billRateMin == null || v.billRateMax == null || v.billRateMax >= v.billRateMin,
    "billRateMax must be >= billRateMin.",
  );

export type CreateJobInput = z.infer<typeof createJobSchema>;

export const updateJobSchema = z
  .object({
    title: z.string().trim().min(2).max(160).optional(),
    description: z.string().trim().min(10).max(20_000).optional(),
    locationCity: z.string().trim().max(100).nullable().optional(),
    locationCountry: z.string().trim().max(100).nullable().optional(),
    workMode: z.enum(WORK_MODES).optional(),
    employmentType: z.enum(EMPLOYMENT_TYPES).optional(),
    openingsCount: z.coerce.number().int().min(1).max(500).optional(),
    minExperienceYears: z.coerce.number().min(0).max(60).nullable().optional(),
    maxExperienceYears: z.coerce.number().min(0).max(60).nullable().optional(),
    billRateMin: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    billRateMax: z.coerce.number().min(0).max(10_000_000).nullable().optional(),
    rateCurrency: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z]{3}$/)
      .nullable()
      .optional(),
    priority: z.enum(JOB_PRIORITIES).optional(),
    status: z.enum(JOB_STATUSES).optional(),
    targetStartDate: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/)
      .nullable()
      .optional(),
    skills: z.array(z.string().trim().min(1).max(80)).max(50).optional(),
  })
  .refine((v) => Object.keys(v).length > 0, "At least one field must be provided.");

export type UpdateJobInput = z.infer<typeof updateJobSchema>;

export const listJobsQuerySchema = z.object({
  q: z.string().trim().max(120).optional(),
  accountId: z.string().uuid().optional(),
  status: z.enum(JOB_STATUSES).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  cursor: z.string().max(500).optional(),
});

export type ListJobsQuery = z.infer<typeof listJobsQuerySchema>;

export const assignRecruiterSchema = z.object({
  userId: z.string().uuid(),
  assignmentRole: z.enum(ASSIGNMENT_ROLES).default("PRIMARY"),
  replacePrimary: z.boolean().default(false),
  reason: z.string().trim().max(500).optional(),
});

export type AssignRecruiterInput = z.infer<typeof assignRecruiterSchema>;
