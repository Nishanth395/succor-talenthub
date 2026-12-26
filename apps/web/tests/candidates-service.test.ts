import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type {
  CandidateNoteRecord,
  CandidatesRepository,
  CandidateSummary,
} from "@/modules/candidates/repository";
import { createCandidatesService } from "@/modules/candidates/service";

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

function makeCandidate(overrides: Partial<CandidateSummary> = {}): CandidateSummary {
  return {
    id: "cand-1",
    fullName: "Priya Nair",
    primaryEmail: "priya@example.com",
    phoneE164: "+919876543210",
    locationCity: "Hyderabad",
    locationCountry: "IN",
    currentTitle: "Staff Engineer",
    currentCompany: "Acme",
    totalExperienceYears: "8.0",
    experienceBand: "LEAD",
    noticePeriodDays: 30,
    expectedCompensation: "3500000.00",
    compensationCurrency: "INR",
    workAuthorization: "Citizen",
    employmentPreferences: ["FULL_TIME"],
    availabilityDate: null,
    availabilityStatus: "WITHIN_30_DAYS",
    isBench: false,
    benchStartDate: null,
    benchNotes: null,
    linkedinUrl: null,
    status: "ACTIVE",
    currentResumeVersionId: null,
    createdBy: "rec-2",
    updatedBy: "rec-2",
    createdAt: new Date("2026-12-26T00:00:00Z"),
    updatedAt: new Date("2026-12-26T00:00:00Z"),
    skills: ["TypeScript", "PostgreSQL"],
    resumeCount: 1,
    latestSuitabilityStatus: "UNREVIEWED",
    latestUploaderName: "Recruiter Two",
    ...overrides,
  };
}

function makeMocks(
  existing: CandidateSummary[] = [makeCandidate()],
  notes: CandidateNoteRecord[] = [],
) {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (event) => {
      audits.push(event);
    }),
  };
  const repository: CandidatesRepository = {
    list: vi.fn(async () => ({ items: existing, nextCursor: null })),
    findById: vi.fn(async (id) => existing.find((c) => c.id === id) ?? null),
    create: vi.fn(async (input, actorId) =>
      makeCandidate({
        id: "cand-new",
        fullName: input.fullName,
        primaryEmail: input.primaryEmail ?? null,
        createdBy: actorId,
        updatedBy: actorId,
      }),
    ),
    update: vi.fn(async (id, input) => ({
      ...(existing.find((c) => c.id === id) ?? makeCandidate({ id })),
      ...(input.fullName ? { fullName: input.fullName } : {}),
    })),
    softDelete: vi.fn(async () => undefined),
    findDuplicates: vi.fn(async () => [
      {
        candidateId: "cand-1",
        fullName: "Priya Nair",
        primaryEmail: "priya@example.com",
        phoneE164: "+919876543210",
        matchReasons: ["EMAIL" as const],
      },
    ]),
    listNotes: vi.fn(async () => notes),
    addNote: vi.fn(async (candidateId, input, authorId) => ({
      id: "note-new",
      candidateId,
      authorId,
      authorName: "Recruiter One",
      visibility: input.visibility,
      body: input.body,
      createdAt: new Date(),
    })),
    mergeCandidates: vi.fn(async () => ({
      transferredResumes: 2,
      transferredNotes: 3,
      transferredSkills: 4,
    })),
  };
  return { service: createCandidatesService({ repository, auditWriter }), repository, audits };
}

describe("candidates module service & RBAC", () => {
  it("allows all authorized recruiters to access the shared candidate pool", async () => {
    const { service } = makeMocks();
    const res = await service.listCandidates(makeActor({ roles: ["RECRUITER"] }), { limit: 25 });
    expect(res.items).toHaveLength(1);
    expect(res.items[0]?.createdBy).toBe("rec-2");
  });

  it("blocks Account Team and HR from browsing the unrestricted candidate database", async () => {
    const { service } = makeMocks();
    await expect(
      service.listCandidates(makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] }), {
        limit: 25,
      }),
    ).rejects.toMatchObject({ statusCode: 403 });

    await expect(
      service.listCandidates(makeActor({ roles: ["HR"] }), { limit: 25 }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("allows Account Team to read a candidate ONLY when submitted to a managed account and redacts expected compensation", async () => {
    const { service } = makeMocks();
    const accountActor = makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] });

    await expect(service.getCandidate(accountActor, "cand-1", ["acc-other"])).rejects.toMatchObject(
      { statusCode: 403 },
    );

    const view = await service.getCandidate(accountActor, "cand-1", ["acc-1"]);
    expect(view.fullName).toBe("Priya Nair");
    expect(view.expectedCompensation).toBeNull();
    expect(view.compensationCurrency).toBeNull();
  });

  it("detects duplicates and emits CANDIDATE_CREATED audit event", async () => {
    const { service, audits } = makeMocks();
    const res = await service.createCandidate(
      makeActor(),
      { fullName: "Priya Nair", primaryEmail: "priya@example.com" },
      "req_cand_1",
    );
    expect(res.possibleDuplicates).toHaveLength(1);
    expect(audits[0]).toMatchObject({ action: "CANDIDATE_CREATED", requestId: "req_cand_1" });
  });

  it("filters note visibility by role", async () => {
    const notes: CandidateNoteRecord[] = [
      {
        id: "1",
        candidateId: "cand-1",
        authorId: "u1",
        authorName: "A",
        visibility: "TEAM",
        body: "team",
        createdAt: new Date(),
      },
      {
        id: "2",
        candidateId: "cand-1",
        authorId: "u1",
        authorName: "A",
        visibility: "MANAGER_ONLY",
        body: "mgr",
        createdAt: new Date(),
      },
      {
        id: "3",
        candidateId: "cand-1",
        authorId: "u1",
        authorName: "A",
        visibility: "HR_ONLY",
        body: "hr",
        createdAt: new Date(),
      },
    ];
    const { service } = makeMocks([makeCandidate()], notes);

    const recNotes = await service.listNotes(makeActor({ roles: ["RECRUITER"] }), "cand-1");
    expect(recNotes.map((n) => n.id)).toEqual(["1"]);

    const mgrNotes = await service.listNotes(makeActor({ roles: ["MANAGER"] }), "cand-1");
    expect(mgrNotes.map((n) => n.id)).toEqual(["1", "2"]);

    const adminNotes = await service.listNotes(makeActor({ roles: ["SUPER_ADMIN"] }), "cand-1");
    expect(adminNotes.map((n) => n.id)).toEqual(["1", "2", "3"]);
  });

  it("restricts candidate merge and archival to Super Admin and emits audit events", async () => {
    const { service, audits } = makeMocks();
    for (const role of ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM"] as const) {
      await expect(
        service.mergeCandidates(
          makeActor({ roles: [role] }),
          {
            sourceCandidateId: "00000000-0000-0000-0000-000000000001",
            targetCandidateId: "00000000-0000-0000-0000-000000000002",
            reason: "Duplicate profile",
          },
          "req_m",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
    }

    const summary = await service.mergeCandidates(
      makeActor({ roles: ["SUPER_ADMIN"] }),
      {
        sourceCandidateId: "00000000-0000-0000-0000-000000000001",
        targetCandidateId: "00000000-0000-0000-0000-000000000002",
        reason: "Duplicate profile",
      },
      "req_m_ok",
    );
    expect(summary.transferredResumes).toBe(2);
    expect(audits[0]).toMatchObject({ action: "CANDIDATE_MERGED", requestId: "req_m_ok" });
  });
});
