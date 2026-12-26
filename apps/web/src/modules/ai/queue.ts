import "server-only";

import { getDb } from "@/lib/db";
import { aiProcessingJobs } from "@/lib/db/schema";
import type { ResumeParseQueue } from "@/modules/resumes/service";

/**
 * Durable resume parse queue adapter implementing Phase 4's `ResumeParseQueue`.
 * Records an idempotent `ai_processing_jobs` ledger entry so uploads are never
 * silently dropped when Cloud Tasks or the AI compliance gate are not yet active.
 */
export function createDurableResumeParseQueue(options?: {
  allowDocumentProcessing?: boolean;
}): ResumeParseQueue {
  const complianceOpen = options?.allowDocumentProcessing ?? false;

  return {
    async enqueueParseJob(params) {
      const db = getDb();
      const idempotencyKey = `parse:${params.resumeVersionId}`;
      await db
        .insert(aiProcessingJobs)
        .values({
          resumeVersionId: params.resumeVersionId,
          jobType: "PARSE_RESUME",
          status: complianceOpen ? "QUEUED" : "BLOCKED_COMPLIANCE",
          idempotencyKey,
          lastError: complianceOpen
            ? null
            : "AI_ALLOW_DOCUMENT_PROCESSING is false (awaiting regional compliance verification).",
        })
        .onConflictDoNothing({ target: aiProcessingJobs.idempotencyKey });
    },
  };
}
