import "server-only";

import { getServerEnv, type ServerEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";

export interface MatchExplanationInput {
  jobTitle: string;
  jobSummary: string;
  candidateTitle: string | null;
  candidateExperienceYears: number | null;
  overallScore: number | null;
  matchedRequiredSkills: string[];
  missingRequiredSkills: string[];
  matchedPreferredSkills: string[];
  unknownDimensions: string[];
}

export interface MatchExplanationOutput {
  provider: string;
  model: string;
  requiresHumanReview: true;
  explanation: {
    summary: string;
    factsObserved: string[];
    inferredNotes: string[];
    unknownsToVerify: string[];
  };
}

export interface AiEmbeddingClient {
  embedQuery(
    text: string,
    requestId: string,
  ): Promise<{
    provider: string;
    model: string;
    dimensions: number;
    embedding: number[];
  }>;
  explainMatch?(input: MatchExplanationInput, requestId: string): Promise<MatchExplanationOutput>;
}

const DEFAULT_TIMEOUT_MS = 10_000;
const EXPLAIN_TIMEOUT_MS = 8_000;

async function fetchWithRetry(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  maxRetries: number,
): Promise<Response> {
  let lastError: unknown;
  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch(url, { ...init, signal: controller.signal });
      if (
        (res.status === 429 || res.status === 502 || res.status === 504) &&
        attempt < maxRetries
      ) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries) {
        await new Promise((r) => setTimeout(r, 250 * (attempt + 1)));
        continue;
      }
    } finally {
      clearTimeout(timeout);
    }
  }
  throw lastError instanceof Error ? lastError : new Error("AI service unreachable.");
}

/**
 * Server-only HTTP client for the private FastAPI AI service (`services/ai`).
 * Always fails closed if the AI service is disabled, unreachable, or rejects auth.
 */
export function createAiServiceClient(env: ServerEnv = getServerEnv()): AiEmbeddingClient {
  const baseUrl = env.AI_SERVICE_URL.replace(/\/$/, "");
  return {
    async embedQuery(text: string, requestId: string) {
      try {
        const res = await fetchWithRetry(
          `${baseUrl}/v1/embeddings`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Request-Id": requestId,
            },
            body: JSON.stringify({ texts: [text] }),
          },
          DEFAULT_TIMEOUT_MS,
          1,
        );

        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: { code?: string; message?: string };
          } | null;
          throw new AppError(
            errBody?.error?.code ?? "AI_SERVICE_UNAVAILABLE",
            errBody?.error?.message ?? "AI semantic search is currently unavailable.",
            res.status === 503 ? 503 : 502,
          );
        }

        const payload = (await res.json()) as {
          data: {
            provider: string;
            model: string;
            dimensions: number;
            embeddings: number[][];
          };
        };
        const first = payload.data.embeddings[0];
        if (!first || first.length === 0) {
          throw new AppError("AI_INVALID_RESPONSE", "AI service returned an empty vector.", 502);
        }
        return {
          provider: payload.data.provider,
          model: payload.data.model,
          dimensions: payload.data.dimensions,
          embedding: first,
        };
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          "AI_SERVICE_UNAVAILABLE",
          "Could not reach the AI service. Ensure it is running and configured.",
          503,
        );
      }
    },

    async explainMatch(input: MatchExplanationInput, requestId: string) {
      try {
        const res = await fetchWithRetry(
          `${baseUrl}/v1/match/explain`,
          {
            method: "POST",
            headers: {
              "Content-Type": "application/json",
              "X-Request-Id": requestId,
            },
            body: JSON.stringify({
              job_title: input.jobTitle,
              job_summary: input.jobSummary.slice(0, 2500),
              candidate_title: input.candidateTitle,
              candidate_experience_years: input.candidateExperienceYears,
              overall_score: input.overallScore,
              matched_required_skills: input.matchedRequiredSkills,
              missing_required_skills: input.missingRequiredSkills,
              matched_preferred_skills: input.matchedPreferredSkills,
              unknown_dimensions: input.unknownDimensions,
            }),
          },
          EXPLAIN_TIMEOUT_MS,
          1,
        );

        if (!res.ok) {
          const errBody = (await res.json().catch(() => null)) as {
            error?: { code?: string; message?: string };
          } | null;
          throw new AppError(
            errBody?.error?.code ?? "AI_EXPLANATION_UNAVAILABLE",
            errBody?.error?.message ?? "AI explanation service is currently unavailable.",
            res.status === 503 ? 503 : 502,
          );
        }

        const payload = (await res.json()) as {
          data: {
            provider: string;
            model: string;
            requires_human_review: true;
            explanation: {
              summary: string;
              facts_observed: string[];
              inferred_notes: string[];
              unknowns_to_verify: string[];
            };
          };
        };
        return {
          provider: payload.data.provider,
          model: payload.data.model,
          requiresHumanReview: true,
          explanation: {
            summary: payload.data.explanation.summary,
            factsObserved: payload.data.explanation.facts_observed,
            inferredNotes: payload.data.explanation.inferred_notes,
            unknownsToVerify: payload.data.explanation.unknowns_to_verify,
          },
        };
      } catch (err) {
        if (err instanceof AppError) throw err;
        throw new AppError(
          "AI_EXPLANATION_UNAVAILABLE",
          "Could not reach the AI service for explanation.",
          503,
        );
      }
    },
  };
}
