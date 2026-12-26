import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { HrRepository, OfferSummary, OnboardingSummary } from "@/modules/hr/repository";
import { createHrService } from "@/modules/hr/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "hr-1",
    identityUid: "fb-1",
    email: "hr@succortech.example",
    fullName: "HR Lead",
    roles: ["HR"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeOffer(overrides: Partial<OfferSummary> = {}): OfferSummary {
  return {
    id: "offer-1",
    submissionId: "sub-1",
    candidateId: "cand-1",
    candidateName: "Priya Nair",
    jobId: "job-1",
    jobCode: "STS-2026-0001",
    jobTitle: "Staff Engineer",
    currency: "INR",
    baseCompensation: "4000000.00",
    compensationDetails: {},
    startDate: "2027-01-15",
    status: "DRAFT",
    notes: null,
    approvedBy: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    ...overrides,
  };
}

function makeOnboarding(): OnboardingSummary {
  return {
    id: "onb-1",
    offerId: "offer-1",
    candidateId: "cand-1",
    candidateName: "Priya Nair",
    employeeCode: "STS-EMP-0001",
    hrOwnerId: "hr-1",
    hrOwnerName: "HR Lead",
    checklist: [{ item: "NDA", completed: false }],
    status: "PRE_BOARDING",
    joinedAt: null,
    notes: null,
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

function makeMocks() {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (ev) => {
      audits.push(ev);
    }),
  };
  const repository: HrRepository = {
    listOffers: vi.fn(async () => [makeOffer()]),
    createOffer: vi.fn(async () => makeOffer()),
    updateOffer: vi.fn(async (_id, input) => makeOffer({ status: input.status ?? "DRAFT" })),
    listOnboarding: vi.fn(async () => [makeOnboarding()]),
    createOnboarding: vi.fn(async () => makeOnboarding()),
    updateOnboarding: vi.fn(async () => makeOnboarding()),
  };
  return { service: createHrService({ repository, auditWriter }), audits };
}

describe("HR service isolation & safe compensation auditing", () => {
  it("blocks RECRUITER, MANAGER, and ACCOUNT_TEAM from offers and onboarding", async () => {
    const { service } = makeMocks();
    for (const role of ["RECRUITER", "MANAGER", "ACCOUNT_TEAM"] as const) {
      const actor = makeActor({ roles: [role] });
      await expect(service.listOffers(actor)).rejects.toMatchObject({ statusCode: 403 });
      await expect(service.listOnboarding(actor)).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("allows HR to create offers and never writes raw compensation values into audit logs", async () => {
    const { service, audits } = makeMocks();
    await service.createOffer(
      makeActor({ roles: ["HR"] }),
      {
        submissionId: "00000000-0000-0000-0000-000000000001",
        currency: "INR",
        baseCompensation: 4200000,
        compensationDetails: { bonus: 300000 },
      },
      "r_off_1",
    );
    expect(audits[0]).toMatchObject({
      action: "OFFER_CREATED",
      entityType: "offer",
      changes: { compensationUpdated: true },
    });
    expect(JSON.stringify(audits[0])).not.toContain("4200000");
  });

  it("allows SUPER_ADMIN to start onboarding and emits ONBOARDING_CREATED", async () => {
    const { service, audits } = makeMocks();
    const rec = await service.createOnboarding(
      makeActor({ roles: ["SUPER_ADMIN"] }),
      {
        offerId: "00000000-0000-0000-0000-000000000002",
        checklist: [{ item: "NDA", completed: false }],
      },
      "r_onb_1",
    );
    expect(rec.employeeCode).toBe("STS-EMP-0001");
    expect(audits[0]).toMatchObject({ action: "ONBOARDING_CREATED" });
  });
});
