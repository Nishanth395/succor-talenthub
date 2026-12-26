import "server-only";

import { eq, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { candidates, resumeParseReviews } from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type { ApplyParseReviewInput, ReviewStatus } from "@/modules/ai/schemas";

export interface ParseReviewRecord {
  id: string;
  resumeVersionId: string;
  candidateId: string | null;
  reviewStatus: ReviewStatus;
  suggestedProfile: Record<string, unknown>;
  modelProvider: string;
  modelName: string;
  appliedFields: string[];
  reviewerNotes: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  createdAt: Date;
}

export interface SemanticCandidateHit {
  candidateId: string;
  resumeVersionId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  locationCity: string | null;
  similarityScore: number;
  modelName: string;
}

export interface AiRepository {
  getParseReviewByResumeVersion(resumeVersionId: string): Promise<ParseReviewRecord | null>;
  applyParseReview(
    resumeVersionId: string,
    input: ApplyParseReviewInput,
    reviewerId: string,
  ): Promise<ParseReviewRecord>;
  semanticSearchCandidates(params: {
    embedding: number[];
    modelName: string;
    limit: number;
  }): Promise<SemanticCandidateHit[]>;
}

const SNAKE_TO_CAMEL: Record<string, string> = {
  fullName: "full_name",
  primaryEmail: "primary_email",
  phoneE164: "phone_e164",
  locationCity: "location_city",
  locationCountry: "location_country",
  currentTitle: "current_title",
  currentCompany: "current_company",
  totalExperienceYears: "total_experience_years",
};

export function createDrizzleAiRepository(): AiRepository {
  return {
    async getParseReviewByResumeVersion(resumeVersionId) {
      const db = getDb();
      const [row] = await db
        .select()
        .from(resumeParseReviews)
        .where(eq(resumeParseReviews.resumeVersionId, resumeVersionId))
        .limit(1);
      if (!row) return null;
      return { ...row, reviewStatus: row.reviewStatus as ReviewStatus };
    },

    async applyParseReview(resumeVersionId, input, reviewerId) {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [review] = await tx
          .select()
          .from(resumeParseReviews)
          .where(eq(resumeParseReviews.resumeVersionId, resumeVersionId))
          .for("update")
          .limit(1);
        if (!review) throw new NotFoundError("No AI parse review found for this resume version.");

        const applied: string[] = [];
        if (
          input.decision !== "DISMISSED" &&
          review.candidateId &&
          input.appliedFields.length > 0
        ) {
          const patch: Record<string, unknown> = { updatedBy: reviewerId, updatedAt: new Date() };
          const profile = review.suggestedProfile;
          for (const field of input.appliedFields) {
            const rawKey = SNAKE_TO_CAMEL[field];
            if (!rawKey) continue;
            const val = profile[rawKey];
            if (val === null || val === undefined) continue;
            patch[field] = field === "totalExperienceYears" ? String(val) : val;
            applied.push(field);
          }
          if (applied.length > 0) {
            await tx.update(candidates).set(patch).where(eq(candidates.id, review.candidateId));
          }
        }

        const [updated] = await tx
          .update(resumeParseReviews)
          .set({
            reviewStatus: input.decision,
            appliedFields: applied,
            reviewerNotes: input.reviewerNotes ?? null,
            reviewedBy: reviewerId,
            reviewedAt: new Date(),
          })
          .where(eq(resumeParseReviews.id, review.id))
          .returning();
        if (!updated) throw new Error("Failed to update parse review.");
        return { ...updated, reviewStatus: updated.reviewStatus as ReviewStatus };
      });
    },

    async semanticSearchCandidates({ embedding, modelName, limit }) {
      const db = getDb();
      const vectorLiteral = `[${embedding.map((n) => (Number.isFinite(n) ? n : 0)).join(",")}]`;
      const result = await db.execute<{
        candidate_id: string;
        resume_version_id: string;
        full_name: string;
        current_title: string | null;
        current_company: string | null;
        location_city: string | null;
        similarity_score: number;
        model_name: string;
      }>(sql`
        SELECT
          c.id AS candidate_id,
          ce.resume_version_id,
          c.full_name,
          c.current_title,
          c.current_company,
          c.location_city,
          ROUND((1 - (ce.embedding <=> ${vectorLiteral}::vector))::numeric, 4)::float8 AS similarity_score,
          ce.model_name
        FROM candidate_embeddings ce
        INNER JOIN candidates c ON c.id = ce.candidate_id
        WHERE c.deleted_at IS NULL
          AND ce.model_name = ${modelName}
        ORDER BY ce.embedding <=> ${vectorLiteral}::vector ASC
        LIMIT ${limit}
      `);

      return result.rows.map((r) => ({
        candidateId: r.candidate_id,
        resumeVersionId: r.resume_version_id,
        fullName: r.full_name,
        currentTitle: r.current_title,
        currentCompany: r.current_company,
        locationCity: r.location_city,
        similarityScore: r.similarity_score,
        modelName: r.model_name,
      }));
    },
  };
}
