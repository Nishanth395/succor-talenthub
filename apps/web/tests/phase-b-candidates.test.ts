import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { StorageSignerClient } from "@/lib/storage/gcs";
import {
  deriveExperienceBand,
  getExperienceBandBounds,
} from "@/modules/candidates/experience-bands";
import type { CandidatesRepository, CandidateSummary } from "@/modules/candidates/repository";
import {
  createCandidateSchema,
  listCandidatesQuerySchema,
  updateCandidateSchema,
} from "@/modules/candidates/schemas";
import { createCandidatesService } from "@/modules/candidates/service";
import type { ResumesRepository, ResumeVersionRecord } from "@/modules/resumes/repository";
import { updateResumeSuitabilitySchema } from "@/modules/resumes/schemas";
import { createResumesService } from "@/modules/resumes/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "00000000-0000-0000-0000-000000000010",
    identityUid: "fb-rec-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeCandidate(overrides: Partial<CandidateSummary> = {}): CandidateSummary {
  return {
    id: "00000000-0000-0000-0000-000000000100",
    fullName: "Asha Verma",
    primaryEmail: "asha@example.com",
    phoneE164: "+15551234567",
    locationCity: "Austin",
    locationCountry: "US",
    currentTitle: "Senior React Developer",
    currentCompany: "TechCorp",
    totalExperienceYears: "6.5",
    experienceBand: "SENIOR",
    noticePeriodDays: 15,
    expectedCompensation: "140000.00",
    compensationCurrency: "USD",
    workAuthorization: "H1B",
    employmentPreferences: ["C2C", "W2"],
    availabilityDate: "2027-01-15",
    availabilityStatus: "WITHIN_15_DAYS",
    isBench: true,
    benchStartDate: "2026-12-01",
    benchNotes: "Available for immediate client interviews",
    linkedinUrl: null,
    status: "ACTIVE",
    currentResumeVersionId: null,
    createdBy: "00000000-0000-0000-0000-000000000010",
    updatedBy: "00000000-0000-0000-0000-000000000010",
    createdAt: new Date("2026-12-26T00:00:00Z"),
    updatedAt: new Date("2026-12-26T00:00:00Z"),
    skills: ["React", "TypeScript"],
    resumeCount: 1,
    latestSuitabilityStatus: "SUITABLE",
    latestUploaderName: "Recruiter One",
    ...overrides,
  };
}

function makeResumeVersion(overrides: Partial<ResumeVersionRecord> = {}): ResumeVersionRecord {
  return {
    id: "00000000-0000-0000-0000-000000000200",
    candidateId: "00000000-0000-0000-0000-000000000100",
    versionNumber: 1,
    storageBucket: "succor-talenthub-resumes-private",
    storageObjectKey: "resumes/2026/12/test.pdf",
    originalFilename: "asha_cv.pdf",
    mimeType: "application/pdf",
    fileSizeBytes: 12000,
    sha256Hash: "a".repeat(64),
    sourceChannel: "WEB_UPLOAD",
    sourceReferenceId: null,
    uploadedBy: "00000000-0000-0000-0000-000000000010",
    uploadedByName: "Recruiter One",
    uploadedAt: new Date("2026-12-26T00:00:00Z"),
    parseStatus: "UPLOADED",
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

describe("Phase B: experience band categorization", () => {
  it("maps exact boundary values to consistent bands", () => {
    expect(deriveExperienceBand(0)).toBe("JUNIOR");
    expect(deriveExperienceBand(1.9)).toBe("JUNIOR");
    expect(deriveExperienceBand(2)).toBe("MID_LEVEL");
    expect(deriveExperienceBand(4.9)).toBe("MID_LEVEL");
    expect(deriveExperienceBand(5)).toBe("SENIOR");
    expect(deriveExperienceBand("7.9")).toBe("SENIOR");
    expect(deriveExperienceBand(8)).toBe("LEAD");
    expect(deriveExperienceBand(11.9)).toBe("LEAD");
    expect(deriveExperienceBand(12)).toBe("PRINCIPAL");
    expect(deriveExperienceBand(25)).toBe("PRINCIPAL");
    expect(deriveExperienceBand(null)).toBeNull();
    expect(deriveExperienceBand(undefined)).toBeNull();
    expect(deriveExperienceBand("")).toBeNull();
    expect(deriveExperienceBand(-1)).toBeNull();
  });

  it("exposes matching SQL bounds for filtering", () => {
    expect(getExperienceBandBounds("JUNIOR")).toEqual({ minInclusive: 0, maxExclusive: 2 });
    expect(getExperienceBandBounds("MID_LEVEL")).toEqual({ minInclusive: 2, maxExclusive: 5 });
    expect(getExperienceBandBounds("SENIOR")).toEqual({ minInclusive: 5, maxExclusive: 8 });
    expect(getExperienceBandBounds("LEAD")).toEqual({ minInclusive: 8, maxExclusive: 12 });
    expect(getExperienceBandBounds("PRINCIPAL")).toEqual({ minInclusive: 12, maxExclusive: null });
  });
});

describe("Phase B: employment preferences, availability & bench validation", () => {
  it("accepts multiple valid employment preferences separate from workAuthorization and deduplicates", () => {
    const parsed = createCandidateSchema.parse({
      fullName: "Asha Verma",
      workAuthorization: "H1B",
      employmentPreferences: ["C2C", "W2", "C2C", "FULL_TIME", "1099"],
      availabilityStatus: "IMMEDIATE",
      availabilityDate: "2027-01-01",
      isBench: true,
      benchStartDate: "2026-12-20",
      benchNotes: "Strong cloud background",
    });

    expect(parsed.workAuthorization).toBe("H1B");
    expect(parsed.employmentPreferences).toEqual(["C2C", "W2", "FULL_TIME", "1099"]);
    expect(parsed.isBench).toBe(true);
    expect(parsed.availabilityStatus).toBe("IMMEDIATE");
  });

  it("rejects invalid employment preference values and malformed dates", () => {
    expect(() =>
      createCandidateSchema.parse({
        fullName: "Test User",
        employmentPreferences: ["H1B"],
      }),
    ).toThrow();

    expect(() =>
      updateCandidateSchema.parse({
        availabilityDate: "01-15-2027",
      }),
    ).toThrow();
  });

  it("validates combined filter query parameters and rejects minExperience > maxExperience", () => {
    const valid = listCandidatesQuerySchema.parse({
      q: "React",
      skills: "React, TypeScript, react",
      minExperience: "3",
      maxExperience: "10",
      experienceBand: "SENIOR",
      employmentPreferences: "c2c,w2",
      availabilityStatus: "WITHIN_15_DAYS",
      isBench: "true",
      suitabilityStatus: "SUITABLE",
      scope: "MY_UPLOADS",
    });

    expect(valid.skills).toEqual(["React", "TypeScript", "react"]);
    expect(valid.employmentPreferences).toEqual(["C2C", "W2"]);
    expect(valid.isBench).toBe("true");
    expect(valid.scope).toBe("MY_UPLOADS");

    expect(() =>
      listCandidatesQuerySchema.parse({
        minExperience: "10",
        maxExperience: "3",
      }),
    ).toThrow();
  });
});

describe("Phase B: recruiter-wise views & bench management service", () => {
  function setup() {
    const audits: AuditEventInput[] = [];
    const auditWriter: AuditLogWriter = {
      write: vi.fn(async (event) => {
        audits.push(event);
      }),
    };
    const repository: CandidatesRepository = {
      list: vi.fn(async () => ({ items: [makeCandidate()], nextCursor: null })),
      findById: vi.fn(async () => makeCandidate()),
      create: vi.fn(async (input, actorId) =>
        makeCandidate({
          createdBy: actorId,
          updatedBy: actorId,
          isBench: input.isBench ?? false,
          employmentPreferences: input.employmentPreferences ?? [],
          availabilityStatus: input.availabilityStatus ?? "UNKNOWN",
        }),
      ),
      update: vi.fn(async (_id, input) =>
        makeCandidate({
          ...(input.isBench !== undefined ? { isBench: input.isBench } : {}),
          ...(input.availabilityStatus !== undefined
            ? { availabilityStatus: input.availabilityStatus }
            : {}),
        }),
      ),
      softDelete: vi.fn(async () => undefined),
      findDuplicates: vi.fn(async () => []),
      listNotes: vi.fn(async () => []),
      addNote: vi.fn(async () => {
        throw new Error("unused");
      }),
      mergeCandidates: vi.fn(async () => ({
        transferredResumes: 0,
        transferredNotes: 0,
        transferredSkills: 0,
      })),
    };
    return {
      service: createCandidatesService({ repository, auditWriter }),
      repository,
      audits,
    };
  }

  it("maps MY_CANDIDATES and MY_UPLOADS scopes to authenticated actor userId", async () => {
    const { service, repository } = setup();
    const actor = makeActor({ userId: "00000000-0000-0000-0000-000000000099" });

    await service.listCandidates(actor, { limit: 25, scope: "MY_CANDIDATES" });
    expect(repository.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ createdBy: actor.userId }),
    );

    await service.listCandidates(actor, { limit: 25, scope: "MY_UPLOADS" });
    expect(repository.list).toHaveBeenLastCalledWith(
      expect.objectContaining({ uploadedBy: actor.userId }),
    );
  });

  it("blocks HR and ACCOUNT_TEAM from recruiter-wise and bench listings", async () => {
    const { service } = setup();
    for (const role of ["HR", "ACCOUNT_TEAM"] as const) {
      await expect(
        service.listCandidates(makeActor({ roles: [role], managedAccountIds: ["acc-1"] }), {
          limit: 25,
          isBench: "true",
          scope: "MY_UPLOADS",
        }),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("audits bench status changes without creating duplicate candidate rows", async () => {
    const { service, audits } = setup();
    const updated = await service.updateCandidate(
      makeActor({ roles: ["MANAGER"] }),
      "00000000-0000-0000-0000-000000000100",
      { isBench: false, availabilityStatus: "NOT_AVAILABLE" },
      "req_bench_1",
    );
    expect(updated.isBench).toBe(false);
    expect(audits[0]).toMatchObject({
      action: "CANDIDATE_UPDATED",
      changes: {
        updatedFields: ["isBench", "availabilityStatus"],
        isBench: false,
        availabilityStatus: "NOT_AVAILABLE",
      },
    });
  });
});

describe("Phase B: resume suitability classification workflow", () => {
  it("requires a reason for UNSUITABLE and HOLD statuses, optional for SUITABLE", () => {
    expect(
      updateResumeSuitabilitySchema.safeParse({ suitabilityStatus: "UNSUITABLE", reason: "" })
        .success,
    ).toBe(false);
    expect(
      updateResumeSuitabilitySchema.safeParse({ suitabilityStatus: "HOLD", reason: "ok" }).success,
    ).toBe(false);
    expect(
      updateResumeSuitabilitySchema.safeParse({
        suitabilityStatus: "UNSUITABLE",
        reason: "Missing required backend experience",
      }).success,
    ).toBe(true);
    expect(updateResumeSuitabilitySchema.safeParse({ suitabilityStatus: "SUITABLE" }).success).toBe(
      true,
    );
  });

  it("records suitability review with audit event and enforces RBAC", async () => {
    const audits: AuditEventInput[] = [];
    const auditWriter: AuditLogWriter = {
      write: vi.fn(async (event) => {
        audits.push(event);
      }),
    };
    const storageClient: StorageSignerClient = {
      getSignedUploadUrl: vi.fn(async () => "https://example.com"),
      getSignedDownloadUrl: vi.fn(async () => "https://example.com"),
      inspectObject: vi.fn(async () => ({
        exists: true,
        sizeBytes: 1,
        contentType: "application/pdf",
        bytes: new Uint8Array(),
      })),
    };
    const repository: ResumesRepository = {
      createPendingVersion: vi.fn(async () => makeResumeVersion()),
      findById: vi.fn(async () => makeResumeVersion()),
      markUploaded: vi.fn(async () => makeResumeVersion()),
      markFailed: vi.fn(async () => undefined),
      findOtherBySha256: vi.fn(async () => []),
      appendEvent: vi.fn(async () => undefined),
      updateSuitability: vi.fn(async (p) => ({
        resume: makeResumeVersion({
          suitabilityStatus: p.suitabilityStatus,
          suitabilityReason: p.reason,
          suitabilityReviewedBy: p.reviewerId,
          suitabilityReviewedAt: new Date("2026-12-26T15:00:00Z"),
        }),
        previousStatus: "UNREVIEWED" as const,
      })),
      listByCandidate: vi.fn(async () => []),
    };

    const service = createResumesService({
      repository,
      storageClient,
      auditWriter,
      bucketName: "succor-talenthub-resumes-private",
      signedUrlTtlSeconds: 300,
    });

    for (const role of ["HR", "ACCOUNT_TEAM"] as const) {
      await expect(
        service.updateSuitability(
          makeActor({ roles: [role] }),
          "00000000-0000-0000-0000-000000000200",
          { suitabilityStatus: "UNSUITABLE", reason: "Not relevant" },
          "req_deny_suit",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }

    const reviewed = await service.updateSuitability(
      makeActor({ roles: ["RECRUITER"] }),
      "00000000-0000-0000-0000-000000000200",
      { suitabilityStatus: "UNSUITABLE", reason: "Outdated tech stack for open roles" },
      "req_suit_ok",
    );

    expect(reviewed.suitabilityStatus).toBe("UNSUITABLE");
    expect(reviewed.suitabilityReason).toBe("Outdated tech stack for open roles");
    expect(audits[0]).toMatchObject({
      action: "RESUME_SUITABILITY_UPDATED",
      entityType: "resume_version",
      changes: {
        previousStatus: "UNREVIEWED",
        suitabilityStatus: "UNSUITABLE",
        hasReason: true,
      },
    });
  });
});

describe("Phase B: migration 0007 & Drizzle journal alignment", () => {
  it("registers 0007_phase_b_candidate_enrichment cleanly in _journal.json and SQL exists", () => {
    const repoRoot = resolve(process.cwd(), "..", "..");
    const journalPath = resolve(repoRoot, "db/migrations/meta/_journal.json");
    const sqlPath = resolve(repoRoot, "db/migrations/0007_phase_b_candidate_enrichment.sql");
    const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
      entries: Array<{ idx: number; tag: string }>;
    };
    const last = journal.entries[journal.entries.length - 1];
    expect(last?.idx).toBe(7);
    expect(last?.tag).toBe("0007_phase_b_candidate_enrichment");

    const sqlText = readFileSync(sqlPath, "utf8");
    expect(sqlText).toContain("employment_preferences");
    expect(sqlText).toContain("availability_status");
    expect(sqlText).toContain("is_bench");
    expect(sqlText).toContain("suitability_status");
    expect(sqlText).toContain("SUITABILITY_REVIEWED");
  });
});
