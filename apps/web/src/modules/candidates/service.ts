import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import type {
  CandidateNoteRecord,
  CandidatesRepository,
  CandidateSummary,
  DuplicateMatch,
} from "@/modules/candidates/repository";
import type {
  CreateCandidateInput,
  CreateCandidateNoteInput,
  DuplicateCheckInput,
  ListCandidatesQuery,
  MergeCandidatesInput,
  NoteVisibility,
  UpdateCandidateInput,
} from "@/modules/candidates/schemas";

export interface CandidatesServiceDeps {
  repository: CandidatesRepository;
  auditWriter: AuditLogWriter;
}

function canReadNoteVisibility(actor: AuthenticatedActor, visibility: NoteVisibility): boolean {
  if (actor.roles.includes("SUPER_ADMIN")) return true;
  if (visibility === "TEAM") return true;
  if (visibility === "MANAGER_ONLY") return actor.roles.includes("MANAGER");
  if (visibility === "HR_ONLY") return actor.roles.includes("HR");
  return false;
}

function redactCandidateCompensation(
  actor: AuthenticatedActor,
  candidate: CandidateSummary,
): CandidateSummary {
  const canSeeExpectedComp =
    actor.roles.includes("SUPER_ADMIN") ||
    actor.roles.includes("MANAGER") ||
    actor.roles.includes("RECRUITER");
  if (canSeeExpectedComp) {
    return candidate;
  }
  return {
    ...candidate,
    expectedCompensation: null,
    compensationCurrency: null,
  };
}

/**
 * Shared Candidate Database service.
 * - RECRUITER / MANAGER / SUPER_ADMIN have full shared candidate visibility.
 * - ACCOUNT_TEAM is strictly blocked from unrestricted candidate browsing/search
 *   (only candidates submitted to managed accounts are permitted).
 * - HR is strictly blocked from candidate records.
 */
export function createCandidatesService(deps: CandidatesServiceDeps) {
  function assertUnrestrictedCandidateRead(actor: AuthenticatedActor): void {
    // Pass empty submittedToAccountIds so ACCOUNT_TEAM fails closed on unrestricted queries.
    assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });
  }

  return {
    async listCandidates(
      actor: AuthenticatedActor,
      query: ListCandidatesQuery,
    ): Promise<{ items: CandidateSummary[]; nextCursor: string | null }> {
      assertUnrestrictedCandidateRead(actor);
      const effectiveQuery: ListCandidatesQuery = {
        ...query,
        ...(query.scope === "MY_CANDIDATES" ? { createdBy: actor.userId } : {}),
        ...(query.scope === "MY_UPLOADS" ? { uploadedBy: actor.userId } : {}),
      };
      const result = await deps.repository.list(effectiveQuery);
      return {
        items: result.items.map((c) => redactCandidateCompensation(actor, c)),
        nextCursor: result.nextCursor,
      };
    },

    async getCandidate(
      actor: AuthenticatedActor,
      candidateId: string,
      submittedToAccountIds?: readonly string[],
    ): Promise<CandidateSummary> {
      assertAuthorized(actor, "candidates:read", {
        submittedToAccountIds: submittedToAccountIds ?? [],
      });
      const candidate = await deps.repository.findById(candidateId);
      if (!candidate) {
        throw new NotFoundError("Candidate not found.");
      }
      return redactCandidateCompensation(actor, candidate);
    },

    async createCandidate(
      actor: AuthenticatedActor,
      input: CreateCandidateInput,
      requestId: string,
    ): Promise<{ candidate: CandidateSummary; possibleDuplicates: DuplicateMatch[] }> {
      assertAuthorized(actor, "candidates:write");

      const possibleDuplicates =
        input.primaryEmail || input.phoneE164
          ? await deps.repository.findDuplicates({
              primaryEmail: input.primaryEmail,
              phoneE164: input.phoneE164,
            })
          : [];

      const created = await deps.repository.create(input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "CANDIDATE_CREATED",
        entityType: "candidate",
        entityId: created.id,
        requestId,
        changes: {
          fullName: created.fullName,
          primaryEmail: created.primaryEmail,
          status: created.status,
          isBench: created.isBench,
          employmentPreferences: created.employmentPreferences,
          availabilityStatus: created.availabilityStatus,
        },
      });

      return { candidate: created, possibleDuplicates };
    },

    async updateCandidate(
      actor: AuthenticatedActor,
      candidateId: string,
      input: UpdateCandidateInput,
      requestId: string,
    ): Promise<CandidateSummary> {
      assertAuthorized(actor, "candidates:write");
      const updated = await deps.repository.update(candidateId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "CANDIDATE_UPDATED",
        entityType: "candidate",
        entityId: updated.id,
        requestId,
        changes: {
          updatedFields: Object.keys(input),
          ...(input.isBench !== undefined ? { isBench: updated.isBench } : {}),
          ...(input.availabilityStatus !== undefined
            ? { availabilityStatus: updated.availabilityStatus }
            : {}),
        },
      });
      return updated;
    },

    async archiveCandidate(
      actor: AuthenticatedActor,
      candidateId: string,
      requestId: string,
    ): Promise<void> {
      assertAuthorized(actor, "candidates:permanent_delete");
      await deps.repository.softDelete(candidateId, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "CANDIDATE_ARCHIVED",
        entityType: "candidate",
        entityId: candidateId,
        requestId,
      });
    },

    async checkDuplicates(
      actor: AuthenticatedActor,
      input: DuplicateCheckInput,
    ): Promise<DuplicateMatch[]> {
      assertUnrestrictedCandidateRead(actor);
      return deps.repository.findDuplicates(input);
    },

    async listNotes(
      actor: AuthenticatedActor,
      candidateId: string,
    ): Promise<CandidateNoteRecord[]> {
      assertUnrestrictedCandidateRead(actor);
      const notes = await deps.repository.listNotes(candidateId);
      return notes.filter((n) => canReadNoteVisibility(actor, n.visibility));
    },

    async addNote(
      actor: AuthenticatedActor,
      candidateId: string,
      input: CreateCandidateNoteInput,
      requestId: string,
    ): Promise<CandidateNoteRecord> {
      assertAuthorized(actor, "candidates:write");
      if (!canReadNoteVisibility(actor, input.visibility)) {
        throw new ForbiddenError("You cannot create a note with this visibility level.");
      }
      const existing = await deps.repository.findById(candidateId);
      if (!existing) throw new NotFoundError("Candidate not found.");

      const note = await deps.repository.addNote(candidateId, input, actor.userId);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "CANDIDATE_NOTE_ADDED",
        entityType: "candidate",
        entityId: candidateId,
        requestId,
        changes: { noteId: note.id, visibility: note.visibility },
      });
      return note;
    },

    async mergeCandidates(
      actor: AuthenticatedActor,
      input: MergeCandidatesInput,
      requestId: string,
    ) {
      assertAuthorized(actor, "candidates:merge");
      const summary = await deps.repository.mergeCandidates({
        sourceCandidateId: input.sourceCandidateId,
        targetCandidateId: input.targetCandidateId,
        actorId: actor.userId,
        reason: input.reason,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "CANDIDATE_MERGED",
        entityType: "candidate",
        entityId: input.targetCandidateId,
        requestId,
        changes: {
          sourceCandidateId: input.sourceCandidateId,
          targetCandidateId: input.targetCandidateId,
          reason: input.reason,
          ...summary,
        },
      });
      return summary;
    },
  };
}
