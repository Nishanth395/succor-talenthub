import { AppError } from "@/lib/errors";
import { TERMINAL_STAGES, type PipelineStageCode } from "@/modules/pipeline/schemas";

/**
 * Explicit allowed stage transition matrix for Succor TalentHub recruitment pipeline.
 * All transitions are enforced server-side inside a database transaction.
 */
export const ALLOWED_STAGE_TRANSITIONS: Readonly<
  Record<PipelineStageCode, readonly PipelineStageCode[]>
> = {
  SOURCED: ["SCREENING", "REJECTED", "WITHDRAWN"],
  SCREENING: ["SUBMITTED_TO_CLIENT", "REJECTED", "WITHDRAWN"],
  SUBMITTED_TO_CLIENT: ["INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"],
  INTERVIEW: ["INTERVIEW", "OFFER", "REJECTED", "WITHDRAWN"],
  OFFER: ["HIRED", "REJECTED", "WITHDRAWN"],
  HIRED: [],
  REJECTED: [],
  WITHDRAWN: [],
};

export function canTransitionStage(from: PipelineStageCode, to: PipelineStageCode): boolean {
  const allowed = ALLOWED_STAGE_TRANSITIONS[from];
  return allowed.includes(to);
}

export function isTerminalStage(stage: PipelineStageCode): boolean {
  return TERMINAL_STAGES.has(stage);
}

export function assertValidStageTransition(from: PipelineStageCode, to: PipelineStageCode): void {
  if (!canTransitionStage(from, to)) {
    throw new AppError(
      "INVALID_STAGE_TRANSITION",
      `Cannot transition submission from '${from}' to '${to}'.`,
      409,
    );
  }
}
