import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { StorageSignerClient } from "@/lib/storage/gcs";
import type { ResumesRepository, ResumeVersionRecord } from "@/modules/resumes/repository";
import { createResumesService, type ResumeParseQueue } from "@/modules/resumes/service";

const VALID_PDF = new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37, 0x0a]);
const SPOOFED_EXE = new Uint8Array([0x4d, 0x5a, 0x90, 0x00, 0x03, 0x00]);

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "rec-1",
    identityUid: "fb-rec-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeVersion(overrides: Partial<ResumeVersionRecord> = {}): ResumeVersionRecord {
  return {
    id: "res-1",
    candidateId: "cand-1",
    versionNumber: 1,
    storageBucket: "succor-talenthub-resumes-private",
    storageObjectKey: "resumes/2026/12/res-1.pdf",
    originalFilename: "priya_resume.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: VALID_PDF.length,
    sha256Hash: null,
    sourceChannel: "WEB_UPLOAD",
    sourceReferenceId: null,
    uploadedBy: "rec-1",
    uploadedByName: "Recruiter One",
    uploadedAt: new Date("2026-12-26T00:00:00Z"),
    parseStatus: "PENDING_UPLOAD",
    parseError: null,
    parsedAt: null,
    suitabilityStatus: "UNREVIEWED",
    suitabilityReason: null,
    suitabilityReviewedBy: null,
    suitabilityReviewedByName: null,
    suitabilityReviewedAt: null,
    ...overrides,
  };
}

function makeMocks(existing: ResumeVersionRecord | null = makeVersion()) {
  const audits: AuditEventInput[] = [];
  const events: string[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (event) => {
      audits.push(event);
    }),
  };
  const storageClient: StorageSignerClient = {
    getSignedUploadUrl: vi.fn(async () => "https://storage.googleapis.com/signed-put"),
    getSignedDownloadUrl: vi.fn(async () => "https://storage.googleapis.com/signed-get"),
    inspectObject: vi.fn(async () => ({
      exists: true,
      sizeBytes: VALID_PDF.length,
      contentType: "application/pdf",
      bytes: VALID_PDF,
    })),
  };
  const parseQueue: ResumeParseQueue = {
    enqueueParseJob: vi.fn(async () => undefined),
  };
  const repository: ResumesRepository = {
    createPendingVersion: vi.fn(async (p) =>
      makeVersion({
        id: p.id,
        candidateId: p.candidateId,
        storageObjectKey: p.storageObjectKey,
        originalFilename: p.originalFilename,
        uploadedBy: p.uploadedBy,
        parseStatus: "PENDING_UPLOAD",
      }),
    ),
    findById: vi.fn(async () => existing),
    findOtherBySha256: vi.fn(async () => []),
    markUploaded: vi.fn(async (p) => ({
      ...(existing ?? makeVersion()),
      sha256Hash: p.sha256Hash,
      fileSizeBytes: p.verifiedSizeBytes,
      parseStatus: "UPLOADED" as const,
    })),
    markFailed: vi.fn(async () => undefined),
    appendEvent: vi.fn(async (p) => {
      events.push(p.eventType);
    }),
    updateSuitability: vi.fn(async (p) => ({
      resume: {
        ...(existing ?? makeVersion()),
        suitabilityStatus: p.suitabilityStatus,
        suitabilityReason: p.reason,
        suitabilityReviewedBy: p.reviewerId,
        suitabilityReviewedAt: new Date("2026-12-26T12:00:00Z"),
      },
      previousStatus: (existing?.suitabilityStatus ?? "UNREVIEWED") as "UNREVIEWED",
    })),
    listByCandidate: vi.fn(async () => []),
  };

  return {
    service: createResumesService({
      repository,
      storageClient,
      auditWriter,
      bucketName: "succor-talenthub-resumes-private",
      signedUrlTtlSeconds: 300,
      parseQueue,
    }),
    repository,
    storageClient,
    audits,
    events,
    parseQueue,
  };
}

describe("resumes module service & private storage", () => {
  it("initiates direct-to-GCS V4 upload intent with sanitized filename and uploader attribution", async () => {
    const { service, repository, audits } = makeMocks();
    const res = await service.initiateUpload(
      makeActor({ userId: "rec-42" }),
      {
        candidateId: "00000000-0000-0000-0000-000000000001",
        filename: "../../secret/candidate_cv.pdf",
        mimeType: "application/pdf",
        fileSizeBytes: 2048,
        sourceChannel: "WEB_UPLOAD",
      },
      "req_up_1",
    );

    expect(res.uploadUrl).toContain("https://storage.googleapis.com/");
    expect(res.requiredHeaders).toEqual({
      "Content-Type": "application/pdf",
      "x-goog-content-length-range": "1,10485760",
    });
    expect(res.storageKey).toMatch(/^resumes\/\d{4}\/\d{2}\/.+\.pdf$/);
    expect(repository.createPendingVersion).toHaveBeenCalledWith(
      expect.objectContaining({
        originalFilename: "candidate_cv.pdf",
        uploadedBy: "rec-42",
      }),
    );
    expect(audits[0]).toMatchObject({ action: "RESUME_UPLOAD_INITIATED", actorId: "rec-42" });
  });

  it("denies HR and Account Team from uploading resumes", async () => {
    const { service } = makeMocks();
    for (const role of ["HR", "ACCOUNT_TEAM"] as const) {
      await expect(
        service.initiateUpload(
          makeActor({ roles: [role] }),
          {
            filename: "cv.pdf",
            mimeType: "application/pdf",
            fileSizeBytes: 1024,
            sourceChannel: "WEB_UPLOAD",
          },
          "req_deny",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("completes upload, verifies magic bytes, detects SHA-256 duplicates, and enqueues parse job", async () => {
    const { service, repository, audits, parseQueue } = makeMocks();
    vi.mocked(repository.findOtherBySha256).mockResolvedValueOnce(["res-older"]);

    const result = await service.completeUpload(makeActor(), "res-1", "req_comp_1");
    expect(result.resume.parseStatus).toBe("UPLOADED");
    expect(result.duplicateDetected).toBe(true);
    expect(result.duplicateOfResumeIds).toEqual(["res-older"]);
    expect(audits[0]).toMatchObject({ action: "RESUME_UPLOAD_COMPLETED" });
    expect(parseQueue.enqueueParseJob).toHaveBeenCalledTimes(1);
  });

  it("rejects spoofed binary disguised as PDF on completion", async () => {
    const { service, storageClient, repository } = makeMocks();
    vi.mocked(storageClient.inspectObject).mockResolvedValueOnce({
      exists: true,
      sizeBytes: SPOOFED_EXE.length,
      contentType: "application/pdf",
      bytes: SPOOFED_EXE,
    });

    await expect(service.completeUpload(makeActor(), "res-1", "req_bad")).rejects.toMatchObject({
      statusCode: 415,
      code: "RESUME_TYPE_UNSUPPORTED",
    });
    expect(repository.markFailed).toHaveBeenCalledTimes(1);
  });

  it("issues short-lived signed download URL only after authorization, event & audit logging", async () => {
    const { service, audits, events } = makeMocks(makeVersion({ parseStatus: "UPLOADED" }));
    const res = await service.getDownloadUrl(makeActor(), "res-1", "req_dl_1");

    expect(res.downloadUrl).toBe("https://storage.googleapis.com/signed-get");
    expect(res.expiresInSeconds).toBe(300);
    expect(events).toEqual(["DOWNLOAD_URL_ISSUED"]);
    expect(audits[0]).toMatchObject({ action: "RESUME_DOWNLOADED", entityId: "res-1" });
  });

  it("blocks Account Team from downloading resumes not submitted to managed accounts", async () => {
    const { service } = makeMocks(makeVersion({ parseStatus: "UPLOADED" }));
    const accountActor = makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] });

    await expect(
      service.getDownloadUrl(accountActor, "res-1", "req_dl_deny", ["acc-other"]),
    ).rejects.toMatchObject({ statusCode: 403 });

    const allowed = await service.getDownloadUrl(accountActor, "res-1", "req_dl_ok", ["acc-1"]);
    expect(allowed.downloadUrl).toContain("storage.googleapis.com");
  });
});
