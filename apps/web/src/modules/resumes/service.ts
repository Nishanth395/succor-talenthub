import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { AppError, ConflictError, NotFoundError } from "@/lib/errors";
import {
  buildResumeStorageKey,
  computeSha256Hex,
  matchesResumeMagicBytes,
  MAX_RESUME_SIZE_BYTES,
  type ResumeMimeType,
  type StorageSignerClient,
  validateResumeUploadConstraints,
} from "@/lib/storage/gcs";
import type {
  ResumesRepository,
  ResumeVersionRecord,
  ResumeVersionWithEvents,
} from "@/modules/resumes/repository";
import type {
  ResumeUploadIntentInput,
  UpdateResumeSuitabilityInput,
} from "@/modules/resumes/schemas";

/**
 * Clean async queue boundary for Phase 5 Cloud Tasks integration.
 */
export interface ResumeParseQueue {
  enqueueParseJob(payload: {
    resumeVersionId: string;
    storageBucket: string;
    storageObjectKey: string;
    requestId: string;
  }): Promise<void>;
}

export interface ResumesServiceDeps {
  repository: ResumesRepository;
  storageClient: StorageSignerClient;
  auditWriter: AuditLogWriter;
  bucketName: string;
  signedUrlTtlSeconds: number;
  parseQueue?: ResumeParseQueue;
}

export function createResumesService(deps: ResumesServiceDeps) {
  return {
    async initiateUpload(
      actor: AuthenticatedActor,
      input: ResumeUploadIntentInput,
      requestId: string,
    ): Promise<{
      resumeVersionId: string;
      uploadUrl: string;
      requiredHeaders: Record<string, string>;
      storageKey: string;
      versionNumber: number;
      expiresInSeconds: number;
    }> {
      assertAuthorized(actor, "resumes:write");

      const validated = validateResumeUploadConstraints({
        filename: input.filename,
        mimeType: input.mimeType,
        fileSizeBytes: input.fileSizeBytes,
      });

      const resumeVersionId = crypto.randomUUID();
      const storageObjectKey = buildResumeStorageKey(resumeVersionId, validated.mimeType);

      const uploadUrl = await deps.storageClient.getSignedUploadUrl({
        bucket: deps.bucketName,
        objectKey: storageObjectKey,
        contentType: validated.mimeType,
        maxBytes: MAX_RESUME_SIZE_BYTES,
        ttlSeconds: deps.signedUrlTtlSeconds,
      });

      const record = await deps.repository.createPendingVersion({
        id: resumeVersionId,
        candidateId: input.candidateId ?? null,
        storageBucket: deps.bucketName,
        storageObjectKey,
        originalFilename: validated.safeFilename,
        mimeType: validated.mimeType,
        fileSizeBytes: validated.fileSizeBytes,
        sourceChannel: input.sourceChannel,
        sourceReferenceId: input.sourceReferenceId ?? null,
        uploadedBy: actor.userId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "RESUME_UPLOAD_INITIATED",
        entityType: "resume_version",
        entityId: record.id,
        requestId,
        changes: {
          candidateId: record.candidateId,
          versionNumber: record.versionNumber,
          originalFilename: record.originalFilename,
          sourceChannel: record.sourceChannel,
        },
      });

      return {
        resumeVersionId: record.id,
        uploadUrl,
        requiredHeaders: {
          "Content-Type": validated.mimeType,
          "x-goog-content-length-range": `1,${MAX_RESUME_SIZE_BYTES}`,
        },
        storageKey: storageObjectKey,
        versionNumber: record.versionNumber,
        expiresInSeconds: deps.signedUrlTtlSeconds,
      };
    },

    async completeUpload(
      actor: AuthenticatedActor,
      resumeVersionId: string,
      requestId: string,
    ): Promise<{
      resume: ResumeVersionRecord;
      duplicateDetected: boolean;
      duplicateOfResumeIds: string[];
    }> {
      assertAuthorized(actor, "resumes:write");

      const existing = await deps.repository.findById(resumeVersionId);
      if (!existing) {
        throw new NotFoundError("Resume version not found.");
      }

      // Idempotent completion: safe for retries.
      if (
        existing.parseStatus === "UPLOADED" ||
        existing.parseStatus === "PARSING" ||
        existing.parseStatus === "PROCESSED"
      ) {
        return { resume: existing, duplicateDetected: false, duplicateOfResumeIds: [] };
      }

      const inspected = await deps.storageClient.inspectObject({
        bucket: existing.storageBucket,
        objectKey: existing.storageObjectKey,
      });

      if (!inspected.exists) {
        throw new ConflictError("Uploaded resume object was not found in private storage.");
      }
      if (inspected.sizeBytes <= 0 || inspected.sizeBytes > MAX_RESUME_SIZE_BYTES) {
        await deps.repository.markFailed({
          resumeVersionId,
          errorMessage: "Uploaded file size is invalid or exceeds policy limits.",
          actorId: actor.userId,
        });
        throw new AppError("RESUME_TOO_LARGE", "Uploaded file size exceeds policy limits.", 413);
      }

      if (!matchesResumeMagicBytes(inspected.bytes, existing.mimeType as ResumeMimeType)) {
        await deps.repository.markFailed({
          resumeVersionId,
          errorMessage: "File contents do not match the declared PDF/DOCX MIME type.",
          actorId: actor.userId,
        });
        throw new AppError(
          "RESUME_TYPE_UNSUPPORTED",
          "Uploaded file contents do not match a valid PDF or DOCX document.",
          415,
        );
      }

      const sha256Hash = computeSha256Hex(inspected.bytes);
      const duplicateOfResumeIds = await deps.repository.findOtherBySha256(
        sha256Hash,
        resumeVersionId,
      );

      const completed = await deps.repository.markUploaded({
        resumeVersionId,
        sha256Hash,
        verifiedSizeBytes: inspected.sizeBytes,
        actorId: actor.userId,
        duplicateOfResumeIds,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "RESUME_UPLOAD_COMPLETED",
        entityType: "resume_version",
        entityId: completed.id,
        requestId,
        changes: {
          candidateId: completed.candidateId,
          sha256Hash,
          fileSizeBytes: completed.fileSizeBytes,
          duplicateDetected: duplicateOfResumeIds.length > 0,
        },
      });

      if (deps.parseQueue) {
        await deps.parseQueue.enqueueParseJob({
          resumeVersionId: completed.id,
          storageBucket: completed.storageBucket,
          storageObjectKey: completed.storageObjectKey,
          requestId,
        });
      }

      return {
        resume: completed,
        duplicateDetected: duplicateOfResumeIds.length > 0,
        duplicateOfResumeIds,
      };
    },

    async getDownloadUrl(
      actor: AuthenticatedActor,
      resumeVersionId: string,
      requestId: string,
      submittedToAccountIds?: readonly string[],
    ): Promise<{ downloadUrl: string; expiresInSeconds: number; filename: string }> {
      assertAuthorized(actor, "resumes:download", {
        submittedToAccountIds: submittedToAccountIds ?? [],
      });

      const existing = await deps.repository.findById(resumeVersionId);
      if (!existing) {
        throw new NotFoundError("Resume version not found.");
      }
      if (existing.parseStatus === "PENDING_UPLOAD") {
        throw new ConflictError("Resume upload has not completed yet.");
      }

      const downloadUrl = await deps.storageClient.getSignedDownloadUrl({
        bucket: existing.storageBucket,
        objectKey: existing.storageObjectKey,
        downloadFilename: existing.originalFilename,
        ttlSeconds: deps.signedUrlTtlSeconds,
      });

      await deps.repository.appendEvent({
        resumeVersionId: existing.id,
        eventType: "DOWNLOAD_URL_ISSUED",
        actorId: actor.userId,
        metadata: { ttlSeconds: deps.signedUrlTtlSeconds },
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "RESUME_DOWNLOADED",
        entityType: "resume_version",
        entityId: existing.id,
        requestId,
        changes: {
          candidateId: existing.candidateId,
          originalFilename: existing.originalFilename,
        },
      });

      return {
        downloadUrl,
        expiresInSeconds: deps.signedUrlTtlSeconds,
        filename: existing.originalFilename,
      };
    },

    async updateSuitability(
      actor: AuthenticatedActor,
      resumeVersionId: string,
      input: UpdateResumeSuitabilityInput,
      requestId: string,
    ): Promise<ResumeVersionRecord> {
      assertAuthorized(actor, "resumes:write");
      const trimmedReason = input.reason?.trim() ? input.reason.trim() : null;
      const { resume, previousStatus } = await deps.repository.updateSuitability({
        resumeVersionId,
        suitabilityStatus: input.suitabilityStatus,
        reason: trimmedReason,
        reviewerId: actor.userId,
      });

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "RESUME_SUITABILITY_UPDATED",
        entityType: "resume_version",
        entityId: resume.id,
        requestId,
        changes: {
          candidateId: resume.candidateId,
          previousStatus,
          suitabilityStatus: resume.suitabilityStatus,
          hasReason: Boolean(trimmedReason),
        },
      });

      return resume;
    },

    async listCandidateResumes(
      actor: AuthenticatedActor,
      candidateId: string,
      submittedToAccountIds?: readonly string[],
    ): Promise<ResumeVersionWithEvents[]> {
      assertAuthorized(actor, "resumes:read", {
        submittedToAccountIds: submittedToAccountIds ?? [],
      });
      return deps.repository.listByCandidate(candidateId);
    },
  };
}
