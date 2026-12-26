export {
  createDrizzleCandidatesRepository,
  type CandidateNoteRecord,
  type CandidatesRepository,
  type CandidateSummary,
  type DuplicateMatch,
} from "@/modules/candidates/repository";
export {
  CANDIDATE_STATUSES,
  createCandidateNoteSchema,
  createCandidateSchema,
  duplicateCheckSchema,
  listCandidatesQuerySchema,
  mergeCandidatesSchema,
  NOTE_VISIBILITIES,
  updateCandidateSchema,
  type CandidateStatus,
  type CreateCandidateInput,
  type CreateCandidateNoteInput,
  type DuplicateCheckInput,
  type ListCandidatesQuery,
  type MergeCandidatesInput,
  type NoteVisibility,
  type UpdateCandidateInput,
} from "@/modules/candidates/schemas";
export { createCandidatesService } from "@/modules/candidates/service";
