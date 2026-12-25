import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { ManagedUserSummary, UsersRepository } from "@/modules/users/repository";
import type { CreateUserInput, UpdateUserInput } from "@/modules/users/schemas";

export interface UsersServiceDeps {
  repository: UsersRepository;
  auditWriter: AuditLogWriter;
}

export function createUsersService(deps: UsersServiceDeps) {
  return {
    async listUsers(actor: AuthenticatedActor): Promise<ManagedUserSummary[]> {
      assertAuthorized(actor, "users:manage");
      return deps.repository.listAll();
    },

    async provisionUser(
      actor: AuthenticatedActor,
      input: CreateUserInput,
      requestId: string,
    ): Promise<ManagedUserSummary> {
      assertAuthorized(actor, "users:manage");
      assertAuthorized(actor, "roles:assign");

      const created = await deps.repository.createWithRole(input, actor.userId);

      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "USER_CREATED",
        entityType: "user",
        entityId: created.id,
        requestId,
        changes: {
          email: created.email,
          identityUid: created.identityUid,
          assignedRole: input.role,
        },
      });

      return created;
    },

    async updateUser(
      actor: AuthenticatedActor,
      targetUserId: string,
      input: UpdateUserInput,
      requestId: string,
    ): Promise<ManagedUserSummary> {
      assertAuthorized(actor, "users:manage");
      if (input.role !== undefined) {
        assertAuthorized(actor, "roles:assign");
      }

      const existing = await deps.repository.findById(targetUserId);
      if (!existing) {
        throw new NotFoundError("User not found.");
      }

      // Prevent self-disable or self-demotion from SUPER_ADMIN.
      if (actor.userId === targetUserId && input.isActive === false) {
        throw new ConflictError("You cannot disable your own account.");
      }
      if (
        existing.roles.includes("SUPER_ADMIN") &&
        (input.isActive === false || (input.role !== undefined && input.role !== "SUPER_ADMIN"))
      ) {
        const activeAdmins = await deps.repository.countActiveSuperAdmins();
        if (activeAdmins <= 1) {
          throw new ConflictError("Cannot remove or disable the last active Super Admin.");
        }
      }

      let updated = existing;

      if (input.isActive !== undefined || input.department !== undefined) {
        updated = await deps.repository.updateStatusAndDepartment(targetUserId, {
          ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
          ...(input.department !== undefined ? { department: input.department } : {}),
        });

        if (input.isActive !== undefined && input.isActive !== existing.isActive) {
          await deps.auditWriter.write({
            actorId: actor.userId,
            actorRole: actor.roles[0] ?? null,
            action: input.isActive ? "USER_ENABLED" : "USER_DISABLED",
            entityType: "user",
            entityId: targetUserId,
            requestId,
            changes: {
              before: { isActive: existing.isActive },
              after: { isActive: input.isActive },
            },
          });
        }
      }

      if (input.role !== undefined && !existing.roles.includes(input.role)) {
        const previousRoles = existing.roles;
        updated = await deps.repository.replaceRole(targetUserId, input.role, actor.userId);
        await deps.auditWriter.write({
          actorId: actor.userId,
          actorRole: actor.roles[0] ?? null,
          action: "USER_ROLE_CHANGED",
          entityType: "user",
          entityId: targetUserId,
          requestId,
          changes: {
            before: { roles: previousRoles },
            after: { roles: [input.role] },
          },
        });
      }

      return updated;
    },
  };
}
