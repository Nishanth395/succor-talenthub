import "server-only";

import type { AiEmbeddingClient } from "@/lib/ai/client";
import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import type {
  AiRepository,
  ParseReviewRecord,
  SemanticCandidateHit,
} from "@/modules/ai/repository";
import type { ApplyParseReviewInput, SemanticSearchQuery } from "@/modules/ai/schemas";

export interface AiServiceDeps {
  repository: AiRepository;
  aiClient: AiEmbeddingClient;
  auditWriter: AuditLogWriter;
}

/**
 * Assistive AI service enforcing:
 * - Unrestricted candidate pool RBAC (`RECRUITER`, `MANAGER`, `SUPER_ADMIN` only).
 * - Human-in-the-loop review before applying any AI-extracted field.
 * - Full audit trail for applied suggestions.
 */
export function createAiService(deps: AiServiceDeps) {
  return {
    async semanticSearch(
      actor: AuthenticatedActor,
      query: SemanticSearchQuery,
      requestId: string,
    ): Promise<{ model: string; hits: SemanticCandidateHit[] }> {
      // Fail closed for ACCOUNT_TEAM (pass empty submittedToAccountIds) and HR.
      assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });

      const embedded = await deps.aiClient.embedQuery(query.q, requestId);
      const hits = await deps.repository.semanticSearchCandidates({
        embedding: embedded.embedding,
        modelName: embedded.model,
        limit: query.limit,
      });
      return { model: embedded.model, hits };
    },

    async getParseReview(
      actor: AuthenticatedActor,
      resumeVersionId: string,
    ): Promise<ParseReviewRecord | null> {
      assertAuthorized(actor, "resumes:read", { submittedToAccountIds: [] });
      return deps.repository.getParseReviewByResumeVersion(resumeVersionId);
    },

    async applyParseReview(
      actor: AuthenticatedActor,
      resumeVersionId: string,
      input: ApplyParseReviewInput,
      requestId: string,
    ): Promise<ParseReviewRecord> {
      assertAuthorized(actor, "candidates:write");
      const updated = await deps.repository.applyParseReview(resumeVersionId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "RESUME_PARSE_REVIEWED",
        entityType: "resume_parse_review",
        entityId: updated.id,
        requestId,
        changes: {
          resumeVersionId,
          candidateId: updated.candidateId,
          decision: input.decision,
          appliedFields: updated.appliedFields,
        },
      });
      return updated;
    },
  };
}
