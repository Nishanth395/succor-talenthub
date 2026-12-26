import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type {
  AccountsRepository,
  AccountSummary,
  CommercialTermsRecord,
} from "@/modules/accounts/repository";
import { createAccountsService } from "@/modules/accounts/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "user-1",
    identityUid: "fb-1",
    email: "u@succortech.example",
    fullName: "Test User",
    roles: ["SUPER_ADMIN"],
    managedAccountIds: [],
    commercialReadAccountIds: [],
    commercialWriteAccountIds: [],
    ...overrides,
  };
}

function makeAccount(id = "acc-1"): AccountSummary {
  return {
    id,
    accountCode: "ACC-2026-0001",
    name: "Acme Corp",
    industry: "FinTech",
    website: "https://acme.example",
    status: "ACTIVE",
    primaryOwnerId: "owner-1",
    primaryOwnerName: "Owner One",
    createdAt: new Date("2026-12-26T00:00:00Z"),
    updatedAt: new Date("2026-12-26T00:00:00Z"),
  };
}

function makeTerms(accountId = "acc-1"): CommercialTermsRecord {
  return {
    id: "term-1",
    accountId,
    currency: "USD",
    defaultBillRateMin: "80.00",
    defaultBillRateMax: "120.00",
    paymentTermsDays: 30,
    markupPercent: "25.00",
    contractReference: "MSA-2026",
    effectiveFrom: "2026-01-01",
    effectiveTo: null,
    notes: null,
    isActive: true,
    updatedBy: "admin-1",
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
  const repository: AccountsRepository = {
    list: vi.fn(async () => ({ items: [makeAccount()], nextCursor: null })),
    findById: vi.fn(async (id) => makeAccount(id)),
    create: vi.fn(async () => makeAccount()),
    update: vi.fn(async (id) => makeAccount(id)),
    listContacts: vi.fn(async () => []),
    addContact: vi.fn(async (accountId, input) => ({
      id: "c-1",
      accountId,
      fullName: input.fullName,
      email: input.email ?? null,
      phoneE164: input.phoneE164 ?? null,
      title: input.title ?? null,
      isPrimary: input.isPrimary,
      isActive: true,
      createdAt: new Date(),
    })),
    listMemberships: vi.fn(async () => []),
    addMembership: vi.fn(async (accountId, input) => ({
      id: "m-1",
      accountId,
      userId: input.userId,
      userName: "Member",
      userEmail: "m@succortech.example",
      membershipRole: input.membershipRole,
      canViewCommercial: input.canViewCommercial,
      canEditCommercial: input.canEditCommercial,
      assignedBy: "admin-1",
      assignedAt: new Date(),
      endedAt: null,
    })),
    endMembership: vi.fn(async () => undefined),
    getActiveCommercialTerms: vi.fn(async (id) => makeTerms(id)),
    upsertCommercialTerms: vi.fn(async (id) => makeTerms(id)),
  };
  return { service: createAccountsService({ repository, auditWriter }), repository, audits };
}

describe("accounts service RBAC & commercial gating", () => {
  it("scopes ACCOUNT_TEAM listAccounts strictly to managedAccountIds", async () => {
    const { service, repository } = makeMocks();
    await service.listAccounts(
      makeActor({ roles: ["ACCOUNT_TEAM"], managedAccountIds: ["acc-1"] }),
      { limit: 25 },
    );
    expect(repository.list).toHaveBeenCalledWith({ limit: 25 }, ["acc-1"]);
  });

  it("blocks HR from accounts and commercial terms", async () => {
    const { service } = makeMocks();
    const hr = makeActor({ roles: ["HR"] });
    await expect(service.listAccounts(hr, { limit: 25 })).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(service.getCommercialTerms(hr, "acc-1")).rejects.toMatchObject({
      statusCode: 403,
    });
  });

  it("blocks ACCOUNT_TEAM from commercial terms unless explicit per-account flag is granted", async () => {
    const { service } = makeMocks();
    const withoutFlag = makeActor({
      roles: ["ACCOUNT_TEAM"],
      managedAccountIds: ["acc-1"],
      commercialReadAccountIds: [],
      commercialWriteAccountIds: [],
    });
    await expect(service.getCommercialTerms(withoutFlag, "acc-1")).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(
      service.upsertCommercialTerms(
        withoutFlag,
        "acc-1",
        { currency: "USD", effectiveFrom: "2026-01-01" },
        "req_1",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    const withReadOnly = makeActor({
      roles: ["ACCOUNT_TEAM"],
      managedAccountIds: ["acc-1"],
      commercialReadAccountIds: ["acc-1"],
      commercialWriteAccountIds: [],
    });
    const terms = await service.getCommercialTerms(withReadOnly, "acc-1");
    expect(terms?.currency).toBe("USD");
    await expect(
      service.upsertCommercialTerms(
        withReadOnly,
        "acc-1",
        { currency: "USD", effectiveFrom: "2026-01-01" },
        "req_2",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });
  });

  it("restricts membership management and account creation to Super Admin and emits audit events", async () => {
    const { service, audits } = makeMocks();
    const mgr = makeActor({ roles: ["MANAGER"] });
    await expect(
      service.createAccount(mgr, { name: "New Co", status: "ACTIVE" }, "r1"),
    ).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(
      service.addMembership(
        mgr,
        "acc-1",
        {
          userId: "00000000-0000-0000-0000-000000000001",
          membershipRole: "ACCOUNT_MANAGER",
          canViewCommercial: false,
          canEditCommercial: false,
        },
        "r2",
      ),
    ).rejects.toMatchObject({ statusCode: 403 });

    await service.createAccount(
      makeActor({ roles: ["SUPER_ADMIN"] }),
      { name: "New Co", status: "ACTIVE" },
      "r3",
    );
    expect(audits[0]).toMatchObject({ action: "ACCOUNT_CREATED", requestId: "r3" });
  });
});
