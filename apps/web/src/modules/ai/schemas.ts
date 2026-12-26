import { z } from "zod";

export const REVIEW_STATUSES = [
  "PENDING_REVIEW",
  "APPROVED",
  "PARTIALLY_APPLIED",
  "DISMISSED",
] as const;
export type ReviewStatus = (typeof REVIEW_STATUSES)[number];

export const REVIEWABLE_FIELDS = [
  "fullName",
  "primaryEmail",
  "phoneE164",
  "locationCity",
  "locationCountry",
  "currentTitle",
  "currentCompany",
  "totalExperienceYears",
] as const;
export type ReviewableField = (typeof REVIEWABLE_FIELDS)[number];

export const semanticSearchQuerySchema = z.object({
  q: z.string().trim().min(3).max(500),
  limit: z.coerce.number().int().min(1).max(50).default(15),
});

export type SemanticSearchQuery = z.infer<typeof semanticSearchQuerySchema>;

export const applyParseReviewSchema = z.object({
  decision: z.enum(["APPROVED", "PARTIALLY_APPLIED", "DISMISSED"]),
  appliedFields: z.array(z.enum(REVIEWABLE_FIELDS)).max(REVIEWABLE_FIELDS.length).default([]),
  reviewerNotes: z.string().trim().max(1000).optional(),
});

export type ApplyParseReviewInput = z.infer<typeof applyParseReviewSchema>;
