import "server-only";

import { and, eq, isNull } from "drizzle-orm";
import type { AuditLogWriter, UserLookupRepository } from "@/lib/auth/session";
import type { AuditEventInput, InternalUserRecord } from "@/lib/auth/types";
import { ROLES, type RoleCode } from "@/lib/constants/roles";
import { getDb } from "@/lib/db";
import { accountTeamMemberships, auditLogs, roles, userRoles, users } from "@/lib/db/schema";
import { redactSensitiveData } from "@/lib/logger";

function isRoleCode(value: string): value is RoleCode {
  return (ROLES as readonly string[]).includes(value);
}

/**
 * Authoritative PostgreSQL user & role repository (Drizzle ORM).
 * Client-side code cannot import this module (`server-only` guard).
 */
export function createDrizzleUserRepository(): UserLookupRepository {
  return {
    async findByIdentityUid(identityUid: string): Promise<InternalUserRecord | null> {
      const db = getDb();
      const userRows = await db
        .select({
          id: users.id,
          identityUid: users.identityUid,
          email: users.email,
          fullName: users.fullName,
          department: users.department,
          isActive: users.isActive,
          emailVerified: users.emailVerified,
          deletedAt: users.deletedAt,
        })
        .from(users)
        .where(eq(users.identityUid, identityUid))
        .limit(1);

      const user = userRows[0];
      if (!user) {
        return null;
      }

      const roleRows = await db
        .select({ code: roles.code })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(eq(userRoles.userId, user.id));

      const assignedRoles = roleRows
        .map((row) => row.code)
        .filter((code): code is RoleCode => isRoleCode(code));

      const membershipRows = await db
        .select({
          accountId: accountTeamMemberships.accountId,
          canViewCommercial: accountTeamMemberships.canViewCommercial,
          canEditCommercial: accountTeamMemberships.canEditCommercial,
        })
        .from(accountTeamMemberships)
        .where(
          and(eq(accountTeamMemberships.userId, user.id), isNull(accountTeamMemberships.endedAt)),
        );

      return {
        ...user,
        roles: assignedRoles,
        managedAccountIds: membershipRows.map((m) => m.accountId),
        commercialReadAccountIds: membershipRows
          .filter((m) => m.canViewCommercial)
          .map((m) => m.accountId),
        commercialWriteAccountIds: membershipRows
          .filter((m) => m.canEditCommercial)
          .map((m) => m.accountId),
      };
    },

    async recordSuccessfulLogin(userId: string): Promise<void> {
      const db = getDb();
      await db
        .update(users)
        .set({ lastLoginAt: new Date(), updatedAt: new Date() })
        .where(eq(users.id, userId));
    },
  };
}

/**
 * Append-only audit log writer backed by PostgreSQL (`audit_logs`).
 * Redacts all sensitive fields (tokens, secrets, passwords, resume text) before persistence.
 */
export function createDrizzleAuditLogWriter(): AuditLogWriter {
  return {
    async write(event: AuditEventInput): Promise<void> {
      const db = getDb();
      const redactedChanges = event.changes
        ? (redactSensitiveData(event.changes) as Record<string, unknown>)
        : null;

      await db.insert(auditLogs).values({
        actorId: event.actorId,
        actorRole: event.actorRole,
        action: event.action,
        entityType: event.entityType,
        entityId: event.entityId ?? null,
        requestId: event.requestId,
        ipAddress: event.ipAddress ?? null,
        userAgent: event.userAgent ?? null,
        changes: redactedChanges,
      });
    },
  };
}
