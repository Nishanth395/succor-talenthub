import "server-only";

import { getServerEnv, type ServerEnv } from "@/lib/env";
import { AppError } from "@/lib/errors";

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
}

/**
 * Server-only HTTP client for the private FastAPI AI service (`services/ai`).
 * Always fails closed if the AI service is disabled, unreachable, or rejects auth.
 */
export function createAiServiceClient(env: ServerEnv = getServerEnv()): AiEmbeddingClient {
  return {
    async embedQuery(text: string, requestId: string) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 10_000);
      try {
        const res = await fetch(`${env.AI_SERVICE_URL.replace(/\/$/, "")}/v1/embeddings`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "X-Request-Id": requestId,
          },
          body: JSON.stringify({ texts: [text] }),
          signal: controller.signal,
        });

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
      } finally {
        clearTimeout(timeout);
      }
    },
  };
}
