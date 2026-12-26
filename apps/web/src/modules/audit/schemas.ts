import { z } from "zod";

export const listAuditLogsQuerySchema = z.object({
  entityType: z.string().trim().max(80).optional(),
  action: z.string().trim().max(80).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().max(500).optional(),
});

export type ListAuditLogsQuery = z.infer<typeof listAuditLogsQuerySchema>;

export const TEAM_AUDIT_ENTITY_TYPES = [
  "candidate",
  "resume_version",
  "resume_parse_review",
  "job",
  "job_assignment",
  "submission",
  "interview",
] as const;

export const HR_AUDIT_ENTITY_TYPES = ["offer", "onboarding_record"] as const;
