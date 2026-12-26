import { describe, expect, it } from "vitest";
import { assertAuthorized, authorize, redactCommercialFields } from "@/lib/auth/authorize";
import type { AuthenticatedActor } from "@/lib/auth/types";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "user-1",
    identityUid: "fb-1",
    email: "user@succortech.example",
    fullName: "Test User",
    roles: ["RECRUITER"],
    managedAccountIds: [],
    ...overrides,
  };
}

describe("Centralized RBAC authorization matrix", () => {
  it("grants recruiters access to complete shared candidate database and active jobs", () => {
    const recruiter = makeActor({ roles: ["RECRUITER"], userId: "rec-1" });
    expect(authorize(recruiter, "candidates:read")).toBe(true);
    expect(authorize(recruiter, "candidates:write")).toBe(true);
    expect(authorize(recruiter, "resumes:download")).toBe(true);
    expect(authorize(recruiter, "jobs:read_active")).toBe(true);

    // Assigned job allowed; unassigned job denied
    expect(authorize(recruiter, "jobs:manage", { assignedUserIds: ["rec-1"] })).toBe(true);
    expect(authorize(recruiter, "jobs:manage", { assignedUserIds: ["rec-2"] })).toBe(false);
    expect(authorize(recruiter, "pipeline:write", { assignedUserIds: ["rec-2"] })).toBe(false);

    // Elevated & sensitive boundaries denied
    expect(authorize(recruiter, "jobs:assign")).toBe(false);
    expect(authorize(recruiter, "commercial:read", { accountId: "acc-1" })).toBe(false);
    expect(authorize(recruiter, "hr:read")).toBe(false);
    expect(authorize(recruiter, "candidates:merge")).toBe(false);
    expect(authorize(recruiter, "candidates:permanent_delete")).toBe(false);
    expect(authorize(recruiter, "users:manage")).toBe(false);
  });

  it("allows managers to assign/reassign jobs and read commercial summaries but not HR or admin", () => {
    const manager = makeActor({ roles: ["MANAGER"] });
    expect(authorize(manager, "candidates:read")).toBe(true);
    expect(authorize(manager, "jobs:assign")).toBe(true);
    expect(authorize(manager, "commercial:read_summary")).toBe(true);
    expect(authorize(manager, "audit:read_team")).toBe(true);

    expect(authorize(manager, "hr:read")).toBe(false);
    expect(authorize(manager, "candidates:permanent_delete")).toBe(false);
    expect(authorize(manager, "users:manage")).toBe(false);
  });

  it("restricts HR strictly to workforce management data", () => {
    const hr = makeActor({ roles: ["HR"] });
    expect(authorize(hr, "hr:read")).toBe(true);
    expect(authorize(hr, "hr:write")).toBe(true);
    expect(authorize(hr, "audit:read_hr")).toBe(true);

    expect(authorize(hr, "candidates:read")).toBe(false);
    expect(authorize(hr, "resumes:download")).toBe(false);
    expect(authorize(hr, "jobs:read_active")).toBe(false);
    expect(authorize(hr, "commercial:read", { accountId: "acc-1" })).toBe(false);
    expect(authorize(hr, "users:manage")).toBe(false);
  });

  it("scopes Account Team strictly to managed accounts and submitted candidates only", () => {
    const accountOwnerNoComm = makeActor({
      roles: ["ACCOUNT_TEAM"],
      managedAccountIds: ["acc-managed"],
    });
    const accountOwner = makeActor({
      roles: ["ACCOUNT_TEAM"],
      managedAccountIds: ["acc-managed"],
      commercialReadAccountIds: ["acc-managed"],
      commercialWriteAccountIds: ["acc-managed"],
    });

    // Commercial access fails closed without explicit per-account flags
    expect(authorize(accountOwnerNoComm, "commercial:read", { accountId: "acc-managed" })).toBe(
      false,
    );
    expect(authorize(accountOwnerNoComm, "commercial:write", { accountId: "acc-managed" })).toBe(
      false,
    );

    // Denied unrestricted candidate DB (no submittedToAccountIds)
    expect(authorize(accountOwner, "candidates:read")).toBe(false);
    expect(
      authorize(accountOwner, "candidates:read", { submittedToAccountIds: ["acc-other"] }),
    ).toBe(false);
    // Allowed only when submitted to a managed account
    expect(
      authorize(accountOwner, "candidates:read", { submittedToAccountIds: ["acc-managed"] }),
    ).toBe(true);
    expect(
      authorize(accountOwner, "resumes:download", { submittedToAccountIds: ["acc-managed"] }),
    ).toBe(true);

    // Commercial data scoped to managed accounts
    expect(authorize(accountOwner, "commercial:read", { accountId: "acc-managed" })).toBe(true);
    expect(authorize(accountOwner, "commercial:write", { accountId: "acc-managed" })).toBe(true);
    expect(authorize(accountOwner, "commercial:read", { accountId: "acc-other" })).toBe(false);

    // No HR, no merge, no admin
    expect(authorize(accountOwner, "hr:read")).toBe(false);
    expect(authorize(accountOwner, "candidates:merge")).toBe(false);
  });

  it("grants Super Admin system-wide permissions", () => {
    const admin = makeActor({ roles: ["SUPER_ADMIN"] });
    expect(authorize(admin, "candidates:merge")).toBe(true);
    expect(authorize(admin, "candidates:permanent_delete")).toBe(true);
    expect(authorize(admin, "users:manage")).toBe(true);
    expect(authorize(admin, "roles:assign")).toBe(true);
    expect(authorize(admin, "audit:read_all")).toBe(true);
    expect(authorize(admin, "hr:write")).toBe(true);
  });

  it("reflects permission changes immediately when role changes in DB", () => {
    const before = makeActor({ userId: "u-9", roles: ["RECRUITER"] });
    expect(authorize(before, "jobs:assign")).toBe(false);

    const promoted = makeActor({ userId: "u-9", roles: ["MANAGER"] });
    expect(authorize(promoted, "jobs:assign")).toBe(true);

    const demoted = makeActor({ userId: "u-9", roles: ["HR"] });
    expect(authorize(demoted, "candidates:read")).toBe(false);
    expect(() => assertAuthorized(demoted, "candidates:read")).toThrow(/permission/i);
  });

  it("redacts sensitive commercial fields for unauthorized callers", () => {
    const job = {
      id: "job-1",
      title: "Senior Cloud Engineer",
      billRateMin: "120000",
      billRateMax: "150000",
      commercialTerms: { margin: 22 },
    };

    const recruiterView = redactCommercialFields(makeActor({ roles: ["RECRUITER"] }), job, "acc-1");
    expect(recruiterView).toEqual({ id: "job-1", title: "Senior Cloud Engineer" });

    const accountView = redactCommercialFields(
      makeActor({
        roles: ["ACCOUNT_TEAM"],
        managedAccountIds: ["acc-1"],
        commercialReadAccountIds: ["acc-1"],
      }),
      job,
      "acc-1",
    );
    expect(accountView).toEqual(job);

    const otherAccountView = redactCommercialFields(
      makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-2"] }),
      job,
      "acc-1",
    );
    expect(otherAccountView).toEqual({ id: "job-1", title: "Senior Cloud Engineer" });
  });
});
