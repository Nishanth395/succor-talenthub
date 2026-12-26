import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { PipelineRepository, SubmissionSummary } from "@/modules/pipeline/repository";
import { createPipelineService } from "@/modules/pipeline/service";
import { assertValidStageTransition, canTransitionStage } from "@/modules/pipeline/transitions";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "rec-1",
    identityUid: "fb-1",
    email: "rec@succortech.example",
    fullName: "Recruiter One",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeSubmission(overrides: Partial<SubmissionSummary> = {}): SubmissionSummary {
  return {
    id: "sub-1",
    jobId: "job-1",
    jobCode: "STS-2026-0001",
    jobTitle: "Staff Engineer",
    accountId: "acc-1",
    accountName: "Acme Corp",
    candidateId: "cand-1",
    candidateName: "Priya Nair",
    candidateEmail: "priya@example.com",
    resumeVersionId: "res-1",
    resumeFilename: "priya.pdf",
    submittedBy: "rec-1",
    submittedByName: "Recruiter One",
    stageCode: "SOURCED",
    submissionNotes: null,
    clientFeedback: null,
    rejectionReason: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
    closedAt: null,
    ...overrides,
  };
}

function makeMocks(assignedUserIds: string[] = ["rec-1"]) {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (ev) => {
      audits.push(ev);
    }),
  };
  const repository: PipelineRepository = {
    getJobAuthContext: vi.fn(async () => ({
      jobId: "job-1",
      accountId: "acc-1",
      status: "OPEN",
      assignedUserIds,
    })),
    getSubmissionById: vi.fn(async () => makeSubmission()),
    listSubmissionsForJob: vi.fn(async () => [makeSubmission()]),
    listSubmissionsForCandidate: vi.fn(async () => [
      makeSubmission({ accountId: "acc-1" }),
      makeSubmission({ id: "sub-2", accountId: "acc-other" }),
    ]),
    getSubmittedAccountIdsForCandidate: vi.fn(async () => ["acc-1", "acc-other"]),
    createSubmission: vi.fn(async () => makeSubmission()),
    transitionStage: vi.fn(async (_id, input) => ({
      submission: makeSubmission({ stageCode: input.toStage }),
      fromStage: "SOURCED" as const,
    })),
    listEvents: vi.fn(async () => []),
    listInterviews: vi.fn(async () => []),
    findInterviewById: vi.fn(async () => null),
    createInterview: vi.fn(async (_id, input) => ({
      id: "int-1",
      submissionId: "sub-1",
      roundNumber: 1,
      interviewType: input.interviewType,
      scheduledAt: new Date(input.scheduledAt),
      durationMinutes: input.durationMinutes,
      interviewerInfo: [],
      locationOrMeetingUrl: null,
      calendarEventRef: null,
      outcome: "PENDING" as const,
      feedback: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    })),
    updateInterview: vi.fn(async () => {
      throw new Error("not used");
    }),
  };
  return { service: createPipelineService({ repository, auditWriter }), repository, audits };
}

describe("pipeline transitions & submission RBAC", () => {
  it("enforces valid stage transitions and rejects invalid jumps / terminal exits", () => {
    expect(canTransitionStage("SOURCED", "SCREENING")).toBe(true);
    expect(canTransitionStage("INTERVIEW", "INTERVIEW")).toBe(true);
    expect(canTransitionStage("SOURCED", "HIRED")).toBe(false);
    expect(canTransitionStage("REJECTED", "OFFER")).toBe(false);
    expect(() => assertValidStageTransition("SOURCED", "HIRED")).toThrow(/Cannot transition/);
  });

  it("blocks unassigned recruiter and ACCOUNT_TEAM from mutating pipeline stages", async () => {
    const unassigned = makeMocks(["rec-other"]);
    await expect(
      unassigned.service.transitionStage(
        makeActor({ userId: "rec-1", roles: ["RECRUITER"] }),
        "sub-1",
        { toStage: "SCREENING" },
        "r1",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const assigned = makeMocks(["rec-1"]);
    await expect(
      assigned.service.transitionStage(
        makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] }),
        "sub-1",
        { toStage: "SCREENING" },
        "r2",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("allows assigned recruiter to submit and transition stages with audit logs", async () => {
    const { service, audits } = makeMocks(["rec-1"]);
    await service.submitCandidate(
      makeActor({ userId: "rec-1" }),
      "job-1",
      { candidateId: "00000000-0000-0000-0000-000000000001", initialStage: "SOURCED" },
      "r_sub",
    );
    expect(audits[0]).toMatchObject({ action: "SUBMISSION_CREATED", requestId: "r_sub" });

    await service.transitionStage(
      makeActor({ userId: "rec-1" }),
      "sub-1",
      { toStage: "SCREENING" },
      "r_stg",
    );
    expect(audits[1]).toMatchObject({ action: "SUBMISSION_STAGE_CHANGED", requestId: "r_stg" });
  });

  it("filters candidate submissions strictly to managed accounts for ACCOUNT_TEAM", async () => {
    const { service } = makeMocks();
    const list = await service.listSubmissionsForCandidate(
      makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] }),
      "cand-1",
    );
    expect(list.map((s) => s.accountId)).toEqual(["acc-1"]);
  });

  it("denies HR from all pipeline endpoints", async () => {
    const { service } = makeMocks();
    await expect(
      service.listSubmissionsForJob(makeActor({ roles: ["HR"] }), "job-1"),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
