import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import type { ManagedUserSummary, UsersRepository } from "@/modules/users/repository";
import { createUserSchema, updateUserSchema } from "@/modules/users/schemas";
import { createUsersService } from "@/modules/users/service";

function makeActor(overrides: Partial<AuthenticatedActor> = {}): AuthenticatedActor {
  return {
    userId: "admin-1",
    identityUid: "fb-admin-1",
    email: "admin@succortech.example",
    fullName: "Admin User",
    roles: ["SUPER_ADMIN"],
    managedAccountIds: [],
    ...overrides,
  };
}

function makeUser(overrides: Partial<ManagedUserSummary> = {}): ManagedUserSummary {
  return {
    id: "u-2",
    identityUid: "fb-user-2",
    email: "rec@succortech.example",
    fullName: "Recruiter Two",
    department: "Talent",
    isActive: true,
    emailVerified: true,
    roles: ["RECRUITER"],
    lastLoginAt: null,
    createdAt: new Date("2026-12-25T00:00:00Z"),
    ...overrides,
  };
}

function makeMocks(existingUsers: ManagedUserSummary[] = [makeUser()]) {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (event) => {
      audits.push(event);
    }),
  };

  const repository: UsersRepository = {
    listAll: vi.fn(async () => existingUsers),
    findById: vi.fn(async (id) => existingUsers.find((u) => u.id === id) ?? null),
    countActiveSuperAdmins: vi.fn(
      async () => existingUsers.filter((u) => u.isActive && u.roles.includes("SUPER_ADMIN")).length,
    ),
    createWithRole: vi.fn(async (input) =>
      makeUser({
        id: "u-created",
        identityUid: input.identityUid,
        email: input.email,
        fullName: input.fullName,
        roles: [input.role],
      }),
    ),
    replaceRole: vi.fn(async (id, role) => ({
      ...(existingUsers.find((u) => u.id === id) ?? makeUser({ id })),
      roles: [role],
    })),
    updateStatusAndDepartment: vi.fn(async (id, patch) => ({
      ...(existingUsers.find((u) => u.id === id) ?? makeUser({ id })),
      ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
      ...(patch.department !== undefined ? { department: patch.department } : {}),
    })),
  };

  return { service: createUsersService({ repository, auditWriter }), repository, audits };
}

describe("users module service", () => {
  it("denies non-Super Admin roles from listing, provisioning, or updating users", async () => {
    const { service } = makeMocks();
    for (const role of ["RECRUITER", "MANAGER", "HR", "ACCOUNT_TEAM"] as const) {
      const actor = makeActor({ roles: [role] });
      await expect(service.listUsers(actor)).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        service.provisionUser(
          actor,
          {
            identityUid: "fb-new-123",
            email: "new@succortech.example",
            fullName: "New User",
            role: "RECRUITER",
            emailVerified: true,
          },
          "req_1",
        ),
      ).rejects.toMatchObject({ statusCode: 403 });
      await expect(
        service.updateUser(actor, "u-2", { isActive: false }, "req_2"),
      ).rejects.toMatchObject({ statusCode: 403 });
    }
  });

  it("provisions user and records USER_CREATED audit event for Super Admin", async () => {
    const { service, audits } = makeMocks();
    const created = await service.provisionUser(
      makeActor(),
      {
        identityUid: "fb-new-999",
        email: "asha@succortech.example",
        fullName: "Asha Rao",
        role: "MANAGER",
        emailVerified: true,
      },
      "req_create",
    );

    expect(created.roles).toEqual(["MANAGER"]);
    expect(audits).toHaveLength(1);
    expect(audits[0]).toMatchObject({
      action: "USER_CREATED",
      entityType: "user",
      entityId: "u-created",
      requestId: "req_create",
    });
  });

  it("audits role changes and status disables", async () => {
    const { service, audits } = makeMocks([makeUser({ id: "u-2", roles: ["RECRUITER"] })]);
    await service.updateUser(makeActor(), "u-2", { role: "HR", isActive: false }, "req_update");

    expect(audits.map((a) => a.action)).toEqual(["USER_DISABLED", "USER_ROLE_CHANGED"]);
  });

  it("prevents Super Admin from disabling their own account", async () => {
    const self = makeUser({ id: "admin-1", roles: ["SUPER_ADMIN"] });
    const { service } = makeMocks([self]);
    await expect(
      service.updateUser(makeActor({ userId: "admin-1" }), "admin-1", { isActive: false }, "req_s"),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("prevents demoting or disabling the last active Super Admin", async () => {
    const lastAdmin = makeUser({ id: "admin-only", roles: ["SUPER_ADMIN"] });
    const { service } = makeMocks([lastAdmin]);
    await expect(
      service.updateUser(
        makeActor({ userId: "other-admin" }),
        "admin-only",
        { role: "MANAGER" },
        "req_last",
      ),
    ).rejects.toMatchObject({ statusCode: 409 });
  });

  it("validates user schemas strictly", () => {
    expect(updateUserSchema.safeParse({}).success).toBe(false);
    expect(
      createUserSchema.safeParse({
        identityUid: "fb-123456",
        email: "bad-email",
        fullName: "A",
        role: "RECRUITER",
      }).success,
    ).toBe(false);
  });
});
