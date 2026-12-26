import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuthenticatedActor } from "@/lib/auth/types";
import type { AuditRepository } from "@/modules/audit/repository";
import { HR_AUDIT_ENTITY_TYPES, TEAM_AUDIT_ENTITY_TYPES } from "@/modules/audit/schemas";
import { createAuditService } from "@/modules/audit/service";

function makeActor(role: AuthenticatedActor["roles"][number]): AuthenticatedActor {
  return {
    userId: "u-1",
    identityUid: "fb-1",
    email: "u@succortech.example",
    fullName: "Test User",
    roles: [role],
    managedAccountIds: [],
  };
}

function makeRepo(): AuditRepository {
  return {
    list: vi.fn(async () => ({ items: [], nextCursor: null })),
  };
}

describe("audit logs role scoping", () => {
  it("grants SUPER_ADMIN unrestricted audit log visibility", async () => {
    const repo = makeRepo();
    const res = await createAuditService(repo).listLogs(makeActor("SUPER_ADMIN"), { limit: 50 });
    expect(res.scope).toBe("ALL");
    expect(repo.list).toHaveBeenCalledWith({ limit: 50 });
  });

  it("restricts MANAGER to TEAM recruitment entities only", async () => {
    const repo = makeRepo();
    const res = await createAuditService(repo).listLogs(makeActor("MANAGER"), { limit: 50 });
    expect(res.scope).toBe("TEAM");
    expect(repo.list).toHaveBeenCalledWith({ limit: 50 }, TEAM_AUDIT_ENTITY_TYPES);
  });

  it("restricts HR to HR entities only", async () => {
    const repo = makeRepo();
    const res = await createAuditService(repo).listLogs(makeActor("HR"), { limit: 50 });
    expect(res.scope).toBe("HR");
    expect(repo.list).toHaveBeenCalledWith({ limit: 50 }, HR_AUDIT_ENTITY_TYPES);
  });

  it("blocks RECRUITER and ACCOUNT_TEAM from reading audit logs", async () => {
    const repo = makeRepo();
    const service = createAuditService(repo);
    await expect(service.listLogs(makeActor("RECRUITER"), { limit: 50 })).rejects.toMatchObject({
      statusCode: 403,
    });
    await expect(service.listLogs(makeActor("ACCOUNT_TEAM"), { limit: 50 })).rejects.toMatchObject({
      statusCode: 403,
    });
  });
});
