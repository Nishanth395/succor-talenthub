import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { JobsRepository, JobSummary } from "@/modules/jobs/repository";
import { createJobsService } from "@/modules/jobs/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "rec-1",
    identityUid: "fb-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    commercialReadAccountIds: [],
    commercialWriteAccountIds: [],
    ...overrides,
  };
}

function makeJob(overrides: Partial<JobSummary> = {}): JobSummary {
  return {
    id: "job-1",
    jobCode: "STS-2026-0001",
    accountId: "acc-1",
    accountName: "Acme Corp",
    hiringContactId: null,
    title: "Senior Backend Engineer",
    description: "Build cloud recruitment platform APIs.",
    locationCity: "Hyderabad",
    locationCountry: "IN",
    workMode: "HYBRID",
    employmentType: "FULL_TIME",
    openingsCount: 2,
    minExperienceYears: "5.0",
    maxExperienceYears: "10.0",
    billRateMin: "90.00",
    billRateMax: "130.00",
    rateCurrency: "USD",
    priority: "HIGH",
    status: "OPEN",
    targetStartDate: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    skills: ["TypeScript", "PostgreSQL"],
    assignedRecruiters: [{ userId: "rec-1", fullName: "Recruiter One", role: "PRIMARY" }],
    ...overrides,
  };
}

function makeMocks(assignedIds: string[] = ["rec-1"]) {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (ev) => {
      audits.push(ev);
    }),
  };
  const repository: JobsRepository = {
    list: vi.fn(async () => ({ items: [makeJob()], nextCursor: null })),
    findById: vi.fn(async () => makeJob()),
    getActiveAssignedUserIds: vi.fn(async () => assignedIds),
    create: vi.fn(async (input) => makeJob({ title: input.title, accountId: input.accountId })),
    update: vi.fn(async () => makeJob()),
    listAssignments: vi.fn(async () => []),
    assignRecruiter: vi.fn(async (_jobId, input) => ({
      record: {
        id: "assign-1",
        jobId: "job-1",
        userId: input.userId,
        userName: "Rec Two",
        userEmail: "rec2@succortech.example",
        assignmentRole: input.assignmentRole,
        assignedBy: "mgr-1",
        assignedAt: new Date(),
        unassignedAt: null,
        reason: input.reason ?? null,
      },
      replacedUserIds: ["rec-1"],
    })),
  };
  return { service: createJobsService({ repository, auditWriter }), repository, audits };
}

describe("jobs service RBAC & commercial redaction", () => {
  it("redacts bill rates for RECRUITER and restricts listJobs to activeOnly", async () => {
    const { service, repository } = makeMocks();
    const res = await service.listJobs(makeActor({ roles: ["RECRUITER"] }), { limit: 25 });
    expect(repository.list).toHaveBeenCalledWith({ limit: 25 }, { activeOnly: true });
    expect(res.items[0]?.billRateMin).toBeNull();
    expect(res.items[0]?.billRateMax).toBeNull();
    expect(res.items[0]?.rateCurrency).toBeNull();
  });

  it("blocks unassigned recruiter from updating job, allows assigned recruiter", async () => {
    const { service } = makeMocks(["rec-other"]);
    await expect(
      service.updateJob(makeActor({ userId: "rec-1" }), "job-1", { title: "Edited" }, "r1"),
    ).rejects.toMatchObject({ statusCode: 403 });

    const assigned = makeMocks(["rec-1"]);
    const updated = await assigned.service.updateJob(
      makeActor({ userId: "rec-1" }),
      "job-1",
      { title: "Edited" },
      "r2",
    );
    expect(updated.billRateMin).toBeNull();
  });

  it("scopes ACCOUNT_TEAM to managedAccountIds and blocks HR", async () => {
    const { service, repository } = makeMocks();
    await service.listJobs(
      makeActor({
        roles: ["ACCOUNT_TEAM"],
        managedAccountIds: ["acc-1"],
        commercialReadAccountIds: ["acc-1"],
      }),
      { limit: 25 },
    );
    expect(repository.list).toHaveBeenCalledWith({ limit: 25 }, { allowedAccountIds: ["acc-1"] });

    await expect(
      service.listJobs(makeActor({ roles: ["HR"] }), { limit: 25 }),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("allows MANAGER to reassign jobs and logs JOB_REASSIGNED", async () => {
    const { service, audits } = makeMocks();
    await expect(
      service.assignRecruiter(
        makeActor({ roles: ["RECRUITER"] }),
        "job-1",
        {
          userId: "00000000-0000-0000-0000-000000000002",
          assignmentRole: "PRIMARY",
          replacePrimary: true,
        },
        "r1",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await service.assignRecruiter(
      makeActor({ roles: ["MANAGER"] }),
      "job-1",
      {
        userId: "00000000-0000-0000-0000-000000000002",
        assignmentRole: "PRIMARY",
        replacePrimary: true,
      },
      "r2",
    );
    expect(audits[0]).toMatchObject({ action: "JOB_REASSIGNED", requestId: "r2" });
  });
});
