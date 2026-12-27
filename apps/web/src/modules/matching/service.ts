import "server-only";

import type { AiEmbeddingClient, MatchExplanationOutput } from "@/lib/ai/client";
import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { NotFoundError, ValidationError } from "@/lib/errors";
import { validateBooleanQuery } from "@/modules/matching/boolean-search";
import type {
  MatchingRepository,
  MatchReviewRecord,
  ResourceInventoryItem,
} from "@/modules/matching/repository";
import type {
  CreateMatchReviewInput,
  MatchCandidatesRequest,
  ResourceSearchQuery,
} from "@/modules/matching/schemas";
import {
  DEFAULT_MATCHING_WEIGHTS,
  evaluateCandidateMatch,
  type MatchJobCriteria,
  type MatchScoreResult,
} from "@/modules/matching/scoring";

export interface RankedCandidateMatch extends MatchScoreResult {
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  totalExperienceYears: number | null;
  employmentPreferences: string[];
  availabilityStatus: string;
  availabilityDate: string | null;
  isBench: boolean;
  benchStartDate: string | null;
  locationCity: string | null;
  locationCountry: string | null;
  latestResumeVersionId: string | null;
  aiExplanation: MatchExplanationOutput["explanation"] | null;
}

export interface EvaluateMatchesResponse {
  job: MatchJobCriteria & { jobId?: string; jobCode?: string };
  matches: RankedCandidateMatch[];
  weightsUsed: Record<string, number>;
  aiNotice: string | null;
  requiresHumanReview: true;
}

export interface MatchingServiceDeps {
  repository: MatchingRepository;
  auditWriter: AuditLogWriter;
  aiClient?: AiEmbeddingClient;
}

/**
 * Intelligent Search & Matching Service.
 *
 * Separation of concerns:
 * 1. Retrieval: parameterized PostgreSQL queries via repository.
 * 2. Ranking: transparent deterministic weighted scoring (`evaluateCandidateMatch`).
 * 3. Explanation: deterministic breakdown always returned; optional PII-minimized
 *    AI narrative degrades gracefully if FastAPI/Vertex AI is unavailable or disabled.
 *
 * Security:
 * - Blocks HR and ACCOUNT_TEAM from unrestricted candidate pool search/matching.
 * - Never sends candidate PII (name, email, phone, compensation) to AI providers.
 * - Logs matching evaluations and human review decisions to immutable audit_logs.
 */
export function createMatchingService(deps: MatchingServiceDeps) {
  function assertUnrestrictedRead(actor: AuthenticatedActor): void {
    assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });
  }

  return {
    async searchResources(
      actor: AuthenticatedActor,
      query: ResourceSearchQuery,
    ): Promise<{ items: ResourceInventoryItem[]; booleanWarnings: string[] }> {
      assertUnrestrictedRead(actor);

      let booleanAst;
      let booleanWarnings: string[] = [];
      if (query.booleanQuery?.trim()) {
        const parsed = validateBooleanQuery(query.booleanQuery);
        if (!parsed.valid || !parsed.ast) {
          throw new ValidationError(
            "Invalid Boolean search syntax.",
            parsed.errors.map((issue) => ({ field: "booleanQuery", issue })),
          );
        }
        booleanAst = parsed.ast;
        booleanWarnings = parsed.warnings;
      }

      const items = await deps.repository.searchResources(query, booleanAst);
      return { items, booleanWarnings };
    },

    async evaluateMatches(
      actor: AuthenticatedActor,
      input: MatchCandidatesRequest,
      requestId: string,
    ): Promise<EvaluateMatchesResponse> {
      assertUnrestrictedRead(actor);

      let jobCriteria: MatchJobCriteria & { jobId?: string; jobCode?: string };
      if (input.jobId) {
        const loaded = await deps.repository.loadJobCriteria(input.jobId);
        if (!loaded) throw new NotFoundError("Job order not found.");
        jobCriteria = {
          jobId: loaded.jobId,
          jobCode: loaded.jobCode,
          title: input.title ?? loaded.title,
          description: input.jobDescription ?? loaded.description,
          requiredSkills: input.requiredSkills ?? loaded.requiredSkills,
          preferredSkills: input.preferredSkills ?? loaded.preferredSkills,
          minExperienceYears:
            input.minExperienceYears !== undefined
              ? input.minExperienceYears
              : loaded.minExperienceYears,
          maxExperienceYears:
            input.maxExperienceYears !== undefined
              ? input.maxExperienceYears
              : loaded.maxExperienceYears,
          workMode: input.workMode !== undefined ? input.workMode : loaded.workMode,
          employmentType:
            input.employmentType !== undefined ? input.employmentType : loaded.employmentType,
          locationCity: input.locationCity !== undefined ? input.locationCity : loaded.locationCity,
          locationCountry:
            input.locationCountry !== undefined ? input.locationCountry : loaded.locationCountry,
        };
      } else {
        jobCriteria = {
          title: input.title ?? "Untitled Requirement",
          description: input.jobDescription ?? "",
          requiredSkills: input.requiredSkills ?? [],
          preferredSkills: input.preferredSkills ?? [],
          minExperienceYears: input.minExperienceYears ?? null,
          maxExperienceYears: input.maxExperienceYears ?? null,
          workMode: input.workMode ?? null,
          employmentType: input.employmentType ?? null,
          locationCity: input.locationCity ?? null,
          locationCountry: input.locationCountry ?? null,
        };
      }

      const poolLimit = Math.min(Math.max(input.limit * 4, 100), 250);
      const candidatesPool = await deps.repository.loadMatchableCandidates({
        benchOnly: input.benchOnly,
        candidateIds: input.candidateIds,
        limit: poolLimit,
      });

      const scored: RankedCandidateMatch[] = candidatesPool
        .map((cand) => {
          const result = evaluateCandidateMatch(jobCriteria, cand, input.weights);
          return {
            ...result,
            fullName: cand.fullName,
            currentTitle: cand.currentTitle,
            currentCompany: cand.currentCompany,
            totalExperienceYears: cand.totalExperienceYears,
            employmentPreferences: cand.employmentPreferences,
            availabilityStatus: cand.availabilityStatus,
            availabilityDate: cand.availabilityDate,
            isBench: cand.isBench,
            benchStartDate: cand.benchStartDate,
            locationCity: cand.locationCity,
            locationCountry: cand.locationCountry,
            latestResumeVersionId: cand.latestResumeVersionId,
            aiExplanation: null,
          };
        })
        .sort((a, b) => {
          const scoreA = a.overallScore ?? -1;
          const scoreB = b.overallScore ?? -1;
          if (scoreB !== scoreA) return scoreB - scoreA;
          return b.evaluabilityCoverage - a.evaluabilityCoverage;
        })
        .slice(0, input.limit);

      let aiNotice: string | null = null;
      if (input.includeAiExplanation && scored.length > 0) {
        const aiExplainFn = deps.aiClient?.explainMatch;
        if (!aiExplainFn) {
          aiNotice =
            "AI narrative explanation service is not configured; deterministic score breakdowns are shown.";
        } else {
          // Only request AI narrative for top 3 results to minimize latency, cost & provider calls.
          // Strictly PII-minimized: never sends name, email, phone, or compensation.
          const topTargets = scored.slice(0, 3);
          for (const target of topTargets) {
            try {
              const explained = await aiExplainFn(
                {
                  jobTitle: jobCriteria.title,
                  jobSummary: jobCriteria.description.slice(0, 1500),
                  candidateTitle: target.currentTitle,
                  candidateExperienceYears: target.totalExperienceYears,
                  overallScore: target.overallScore,
                  matchedRequiredSkills: target.matchedRequiredSkills.map((m) => m.skill),
                  missingRequiredSkills: target.missingRequiredSkills,
                  matchedPreferredSkills: target.matchedPreferredSkills.map((m) => m.skill),
                  unknownDimensions: target.unknownDimensions,
                },
                requestId,
              );
              target.aiExplanation = explained.explanation;
            } catch (err) {
              aiNotice =
                err instanceof Error
                  ? `Deterministic scores returned. Optional AI narrative unavailable: ${err.message}`
                  : "Deterministic scores returned. Optional AI narrative is currently unavailable.";
              break;
            }
          }
        }
      }

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: input.benchOnly ? "BENCH_MATCH_VIEWED" : "MATCH_EVALUATED",
        entityType: input.jobId ? "job" : "candidate_match",
        entityId: input.jobId ?? "adhoc",
        requestId,
        changes: {
          benchOnly: input.benchOnly,
          candidatesEvaluated: candidatesPool.length,
          resultsReturned: scored.length,
          includeAiExplanation: input.includeAiExplanation,
        },
      });

      const weightsUsed: Record<string, number> = {
        ...DEFAULT_MATCHING_WEIGHTS,
        ...(input.weights ?? {}),
      };

      return {
        job: jobCriteria,
        matches: scored,
        weightsUsed,
        aiNotice,
        requiresHumanReview: true,
      };
    },

    async recordMatchReview(
      actor: AuthenticatedActor,
      input: CreateMatchReviewInput,
      requestId: string,
    ): Promise<MatchReviewRecord> {
      assertAuthorized(actor, "candidates:write");
      const saved = await deps.repository.saveMatchReview(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "MATCH_REVIEW_RECORDED",
        entityType: "candidate_match_review",
        entityId: saved.id,
        requestId,
        changes: {
          jobId: saved.jobId,
          candidateId: saved.candidateId,
          reviewStatus: saved.reviewStatus,
          overallScore: saved.overallScore,
        },
      });
      return saved;
    },

    async listMatchReviews(
      actor: AuthenticatedActor,
      params: { jobId?: string; candidateId?: string; limit?: number },
    ): Promise<MatchReviewRecord[]> {
      assertUnrestrictedRead(actor);
      return deps.repository.listMatchReviews(params);
    },
  };
}
