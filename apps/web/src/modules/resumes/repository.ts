import "server-only";

import { and, desc, eq, inArray, isNotNull, isNull, ne, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { candidates, resumeEvents, resumeVersions, users } from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type {
  ResumeParseStatus,
  ResumeSourceChannel,
  SuitabilityStatus,
} from "@/modules/resumes/schemas";

export interface ResumeVersionRecord {
  id: string;
  candidateId: string | null;
  versionNumber: number;
  storageBucket: string;
  storageObjectKey: string;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string | null;
  sourceChannel: ResumeSourceChannel;
  sourceReferenceId: string | null;
  uploadedBy: string;
  uploadedByName?: string | null;
  uploadedAt: Date;
  parseStatus: ResumeParseStatus;
  parseError: string | null;
  parsedAt: Date | null;
  suitabilityStatus: SuitabilityStatus;
  suitabilityReason: string | null;
  suitabilityReviewedBy: string | null;
  suitabilityReviewedByName?: string | null;
  suitabilityReviewedAt: Date | null;
}

export interface ResumeEventRecord {
  id: string;
  resumeVersionId: string;
  eventType: string;
  actorId: string | null;
  actorName?: string | null;
  metadata: Record<string, unknown>;
  createdAt: Date;
}

export interface ResumeVersionWithEvents extends ResumeVersionRecord {
  events: ResumeEventRecord[];
}

export interface ResumesRepository {
  createPendingVersion(params: {
    id: string;
    candidateId: string | null;
    storageBucket: string;
    storageObjectKey: string;
    originalFilename: string;
    mimeType: string;
    fileSizeBytes: number;
    sourceChannel: ResumeSourceChannel;
    sourceReferenceId: string | null;
    uploadedBy: string;
  }): Promise<ResumeVersionRecord>;
  findById(resumeVersionId: string): Promise<ResumeVersionRecord | null>;
  markUploaded(params: {
    resumeVersionId: string;
    sha256Hash: string;
    verifiedSizeBytes: number;
    actorId: string;
    duplicateOfResumeIds: string[];
  }): Promise<ResumeVersionRecord>;
  markFailed(params: {
    resumeVersionId: string;
    errorMessage: string;
    actorId: string;
  }): Promise<void>;
  findOtherBySha256(sha256Hash: string, excludeResumeVersionId: string): Promise<string[]>;
  appendEvent(params: {
    resumeVersionId: string;
    eventType: string;
    actorId: string | null;
    metadata?: Record<string, unknown>;
  }): Promise<void>;
  updateSuitability(params: {
    resumeVersionId: string;
    suitabilityStatus: SuitabilityStatus;
    reason: string | null;
    reviewerId: string;
  }): Promise<{ resume: ResumeVersionRecord; previousStatus: SuitabilityStatus }>;
  listByCandidate(candidateId: string): Promise<ResumeVersionWithEvents[]>;
}

async function loadUserNames(userIds: string[]): Promise<Map<string, string>> {
  const unique = Array.from(new Set(userIds.filter(Boolean)));
  if (unique.length === 0) return new Map();
  const db = getDb();
  const rows = await db
    .select({ id: users.id, fullName: users.fullName })
    .from(users)
    .where(inArray(users.id, unique));
  return new Map(rows.map((r) => [r.id, r.fullName]));
}

export function createDrizzleResumesRepository(): ResumesRepository {
  return {
    async createPendingVersion(params) {
      const db = getDb();
      return db.transaction(async (tx) => {
        let versionNumber = 1;
        if (params.candidateId) {
          // Lock the active candidate row so concurrent uploads cannot collide on version_number.
          const [cand] = await tx
            .select({ id: candidates.id })
            .from(candidates)
            .where(and(eq(candidates.id, params.candidateId), isNull(candidates.deletedAt)))
            .for("update")
            .limit(1);
          if (!cand) {
            throw new NotFoundError("Target candidate not found.");
          }
          const [maxRow] = await tx
            .select({
              maxVer: sql<number>`coalesce(max(${resumeVersions.versionNumber}), 0)::int`,
            })
            .from(resumeVersions)
            .where(eq(resumeVersions.candidateId, params.candidateId));
          versionNumber = (maxRow?.maxVer ?? 0) + 1;
        }

        const [inserted] = await tx
          .insert(resumeVersions)
          .values({
            id: params.id,
            candidateId: params.candidateId,
            versionNumber,
            storageBucket: params.storageBucket,
            storageObjectKey: params.storageObjectKey,
            originalFilename: params.originalFilename,
            mimeType: params.mimeType,
            fileSizeBytes: params.fileSizeBytes,
            sourceChannel: params.sourceChannel,
            sourceReferenceId: params.sourceReferenceId,
            uploadedBy: params.uploadedBy,
            parseStatus: "PENDING_UPLOAD",
          })
          .returning();

        if (!inserted) throw new Error("Failed to create resume version record.");

        await tx.insert(resumeEvents).values({
          resumeVersionId: inserted.id,
          eventType: "UPLOAD_INITIATED",
          actorId: params.uploadedBy,
          metadata: {
            originalFilename: params.originalFilename,
            mimeType: params.mimeType,
            fileSizeBytes: params.fileSizeBytes,
            sourceChannel: params.sourceChannel,
          },
        });

        return {
          ...inserted,
          sourceChannel: inserted.sourceChannel as ResumeSourceChannel,
          parseStatus: inserted.parseStatus as ResumeParseStatus,
          suitabilityStatus: inserted.suitabilityStatus as SuitabilityStatus,
        };
      });
    },

    async findById(resumeVersionId) {
      const db = getDb();
      const rows = await db
        .select({
          id: resumeVersions.id,
          candidateId: resumeVersions.candidateId,
          versionNumber: resumeVersions.versionNumber,
          storageBucket: resumeVersions.storageBucket,
          storageObjectKey: resumeVersions.storageObjectKey,
          originalFilename: resumeVersions.originalFilename,
          mimeType: resumeVersions.mimeType,
          fileSizeBytes: resumeVersions.fileSizeBytes,
          sha256Hash: resumeVersions.sha256Hash,
          sourceChannel: resumeVersions.sourceChannel,
          sourceReferenceId: resumeVersions.sourceReferenceId,
          uploadedBy: resumeVersions.uploadedBy,
          uploadedByName: users.fullName,
          uploadedAt: resumeVersions.uploadedAt,
          parseStatus: resumeVersions.parseStatus,
          parseError: resumeVersions.parseError,
          parsedAt: resumeVersions.parsedAt,
          suitabilityStatus: resumeVersions.suitabilityStatus,
          suitabilityReason: resumeVersions.suitabilityReason,
          suitabilityReviewedBy: resumeVersions.suitabilityReviewedBy,
          suitabilityReviewedAt: resumeVersions.suitabilityReviewedAt,
        })
        .from(resumeVersions)
        .leftJoin(users, eq(resumeVersions.uploadedBy, users.id))
        .where(eq(resumeVersions.id, resumeVersionId))
        .limit(1);

      const row = rows[0];
      if (!row) return null;
      const reviewerNameMap = row.suitabilityReviewedBy
        ? await loadUserNames([row.suitabilityReviewedBy])
        : new Map<string, string>();
      return {
        ...row,
        sourceChannel: row.sourceChannel as ResumeSourceChannel,
        parseStatus: row.parseStatus as ResumeParseStatus,
        suitabilityStatus: row.suitabilityStatus as SuitabilityStatus,
        suitabilityReviewedByName: row.suitabilityReviewedBy
          ? (reviewerNameMap.get(row.suitabilityReviewedBy) ?? null)
          : null,
      };
    },

    async findOtherBySha256(sha256Hash, excludeResumeVersionId) {
      const db = getDb();
      const rows = await db
        .select({ id: resumeVersions.id })
        .from(resumeVersions)
        .where(
          sql`${resumeVersions.sha256Hash} = ${sha256Hash} AND ${resumeVersions.id} <> ${excludeResumeVersionId}`,
        );
      return rows.map((r) => r.id);
    },

    async markUploaded(params) {
      const db = getDb();
      await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(resumeVersions)
          .set({
            sha256Hash: params.sha256Hash,
            fileSizeBytes: params.verifiedSizeBytes,
            parseStatus: "UPLOADED",
            parseError: null,
          })
          .where(eq(resumeVersions.id, params.resumeVersionId))
          .returning();

        if (!updated) throw new NotFoundError("Resume version not found.");

        await tx.insert(resumeEvents).values({
          resumeVersionId: params.resumeVersionId,
          eventType: "UPLOAD_COMPLETED",
          actorId: params.actorId,
          metadata: {
            sha256Hash: params.sha256Hash,
            verifiedSizeBytes: params.verifiedSizeBytes,
          },
        });

        if (params.duplicateOfResumeIds.length > 0) {
          await tx.insert(resumeEvents).values({
            resumeVersionId: params.resumeVersionId,
            eventType: "DUPLICATE_DETECTED",
            actorId: params.actorId,
            metadata: { matchingResumeVersionIds: params.duplicateOfResumeIds },
          });
        }

        if (updated.candidateId) {
          await tx
            .update(candidates)
            .set({
              currentResumeVersionId: updated.id,
              updatedBy: params.actorId,
              updatedAt: new Date(),
            })
            .where(eq(candidates.id, updated.candidateId));
          await tx.insert(resumeEvents).values({
            resumeVersionId: updated.id,
            eventType: "MARKED_CURRENT",
            actorId: params.actorId,
            metadata: { candidateId: updated.candidateId },
          });
        }
      });

      const refreshed = await this.findById(params.resumeVersionId);
      if (!refreshed) throw new NotFoundError("Resume version not found.");
      return refreshed;
    },

    async markFailed(params) {
      const db = getDb();
      await db.transaction(async (tx) => {
        await tx
          .update(resumeVersions)
          .set({ parseStatus: "FAILED", parseError: params.errorMessage.slice(0, 500) })
          .where(eq(resumeVersions.id, params.resumeVersionId));
        await tx.insert(resumeEvents).values({
          resumeVersionId: params.resumeVersionId,
          eventType: "PARSE_FAILED",
          actorId: params.actorId,
          metadata: { reason: params.errorMessage.slice(0, 200) },
        });
      });
    },

    async appendEvent(params) {
      const db = getDb();
      await db.insert(resumeEvents).values({
        resumeVersionId: params.resumeVersionId,
        eventType: params.eventType,
        actorId: params.actorId,
        metadata: params.metadata ?? {},
      });
    },

    async updateSuitability(params) {
      const db = getDb();
      const previousStatus = await db.transaction(async (tx) => {
        const [existing] = await tx
          .select({
            id: resumeVersions.id,
            suitabilityStatus: resumeVersions.suitabilityStatus,
          })
          .from(resumeVersions)
          .where(eq(resumeVersions.id, params.resumeVersionId))
          .for("update")
          .limit(1);
        if (!existing) {
          throw new NotFoundError("Resume version not found.");
        }

        const prev = existing.suitabilityStatus as SuitabilityStatus;
        await tx
          .update(resumeVersions)
          .set({
            suitabilityStatus: params.suitabilityStatus,
            suitabilityReason: params.reason,
            suitabilityReviewedBy: params.reviewerId,
            suitabilityReviewedAt: new Date(),
          })
          .where(eq(resumeVersions.id, params.resumeVersionId));

        await tx.insert(resumeEvents).values({
          resumeVersionId: params.resumeVersionId,
          eventType: "SUITABILITY_REVIEWED",
          actorId: params.reviewerId,
          metadata: {
            previousStatus: prev,
            suitabilityStatus: params.suitabilityStatus,
            reason: params.reason,
          },
        });
        return prev;
      });

      const refreshed = await this.findById(params.resumeVersionId);
      if (!refreshed) throw new NotFoundError("Resume version not found.");
      return { resume: refreshed, previousStatus };
    },

    async listByCandidate(candidateId) {
      const db = getDb();
      const versions = await db
        .select({
          id: resumeVersions.id,
          candidateId: resumeVersions.candidateId,
          versionNumber: resumeVersions.versionNumber,
          storageBucket: resumeVersions.storageBucket,
          storageObjectKey: resumeVersions.storageObjectKey,
          originalFilename: resumeVersions.originalFilename,
          mimeType: resumeVersions.mimeType,
          fileSizeBytes: resumeVersions.fileSizeBytes,
          sha256Hash: resumeVersions.sha256Hash,
          sourceChannel: resumeVersions.sourceChannel,
          sourceReferenceId: resumeVersions.sourceReferenceId,
          uploadedBy: resumeVersions.uploadedBy,
          uploadedByName: users.fullName,
          uploadedAt: resumeVersions.uploadedAt,
          parseStatus: resumeVersions.parseStatus,
          parseError: resumeVersions.parseError,
          parsedAt: resumeVersions.parsedAt,
          suitabilityStatus: resumeVersions.suitabilityStatus,
          suitabilityReason: resumeVersions.suitabilityReason,
          suitabilityReviewedBy: resumeVersions.suitabilityReviewedBy,
          suitabilityReviewedAt: resumeVersions.suitabilityReviewedAt,
        })
        .from(resumeVersions)
        .leftJoin(users, eq(resumeVersions.uploadedBy, users.id))
        .where(
          and(
            eq(resumeVersions.candidateId, candidateId),
            isNotNull(resumeVersions.candidateId),
            ne(resumeVersions.parseStatus, "PENDING_UPLOAD"),
          ),
        )
        .orderBy(desc(resumeVersions.versionNumber));

      if (versions.length === 0) return [];
      const versionIds = versions.map((v) => v.id);
      const reviewerIds = versions
        .map((v) => v.suitabilityReviewedBy)
        .filter((v): v is string => Boolean(v));

      const [events, reviewerNameMap] = await Promise.all([
        db
          .select({
            id: resumeEvents.id,
            resumeVersionId: resumeEvents.resumeVersionId,
            eventType: resumeEvents.eventType,
            actorId: resumeEvents.actorId,
            actorName: users.fullName,
            metadata: resumeEvents.metadata,
            createdAt: resumeEvents.createdAt,
          })
          .from(resumeEvents)
          .leftJoin(users, eq(resumeEvents.actorId, users.id))
          .where(inArray(resumeEvents.resumeVersionId, versionIds))
          .orderBy(desc(resumeEvents.createdAt)),
        loadUserNames(reviewerIds),
      ]);

      const eventMap = new Map<string, ResumeEventRecord[]>();
      for (const ev of events) {
        const list = eventMap.get(ev.resumeVersionId) ?? [];
        list.push(ev);
        eventMap.set(ev.resumeVersionId, list);
      }

      return versions.map((v) => ({
        ...v,
        sourceChannel: v.sourceChannel as ResumeSourceChannel,
        parseStatus: v.parseStatus as ResumeParseStatus,
        suitabilityStatus: v.suitabilityStatus as SuitabilityStatus,
        suitabilityReviewedByName: v.suitabilityReviewedBy
          ? (reviewerNameMap.get(v.suitabilityReviewedBy) ?? null)
          : null,
        events: eventMap.get(v.id) ?? [],
      }));
    },
  };
}
