import "server-only";

import { asc, eq } from "drizzle-orm";
import { ROLES, type RoleCode } from "@/lib/constants/roles";
import { getDb } from "@/lib/db";
import { roles, userRoles, users } from "@/lib/db/schema";
import { ConflictError, NotFoundError } from "@/lib/errors";
import type { CreateUserInput } from "@/modules/users/schemas";

export interface ManagedUserSummary {
  id: string;
  identityUid: string;
  email: string;
  fullName: string;
  department: string | null;
  isActive: boolean;
  emailVerified: boolean;
  roles: RoleCode[];
  lastLoginAt: Date | null;
  createdAt: Date;
}

export interface UsersRepository {
  listAll(): Promise<ManagedUserSummary[]>;
  findById(userId: string): Promise<ManagedUserSummary | null>;
  countActiveSuperAdmins(): Promise<number>;
  createWithRole(input: CreateUserInput, assignedBy: string): Promise<ManagedUserSummary>;
  replaceRole(userId: string, role: RoleCode, assignedBy: string): Promise<ManagedUserSummary>;
  updateStatusAndDepartment(
    userId: string,
    patch: { isActive?: boolean; department?: string | null },
  ): Promise<ManagedUserSummary>;
}

function isRoleCode(value: string): value is RoleCode {
  return (ROLES as readonly string[]).includes(value);
}

async function fetchRolesByUserId(): Promise<Map<string, RoleCode[]>> {
  const db = getDb();
  const rows = await db
    .select({ userId: userRoles.userId, code: roles.code })
    .from(userRoles)
    .innerJoin(roles, eq(userRoles.roleId, roles.id));

  const map = new Map<string, RoleCode[]>();
  for (const row of rows) {
    if (!isRoleCode(row.code)) continue;
    const list = map.get(row.userId) ?? [];
    list.push(row.code);
    map.set(row.userId, list);
  }
  return map;
}

export function createDrizzleUsersRepository(): UsersRepository {
  return {
    async listAll(): Promise<ManagedUserSummary[]> {
      const db = getDb();
      const [userRows, roleMap] = await Promise.all([
        db
          .select({
            id: users.id,
            identityUid: users.identityUid,
            email: users.email,
            fullName: users.fullName,
            department: users.department,
            isActive: users.isActive,
            emailVerified: users.emailVerified,
            lastLoginAt: users.lastLoginAt,
            createdAt: users.createdAt,
          })
          .from(users)
          .orderBy(asc(users.email)),
        fetchRolesByUserId(),
      ]);

      return userRows.map((u) => ({
        ...u,
        roles: roleMap.get(u.id) ?? [],
      }));
    },

    async findById(userId: string): Promise<ManagedUserSummary | null> {
      const db = getDb();
      const rows = await db
        .select({
          id: users.id,
          identityUid: users.identityUid,
          email: users.email,
          fullName: users.fullName,
          department: users.department,
          isActive: users.isActive,
          emailVerified: users.emailVerified,
          lastLoginAt: users.lastLoginAt,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);

      const user = rows[0];
      if (!user) return null;

      const roleRows = await db
        .select({ code: roles.code })
        .from(userRoles)
        .innerJoin(roles, eq(userRoles.roleId, roles.id))
        .where(eq(userRoles.userId, user.id));

      return {
        ...user,
        roles: roleRows.map((r) => r.code).filter((c): c is RoleCode => isRoleCode(c)),
      };
    },

    async countActiveSuperAdmins(): Promise<number> {
      const all = await this.listAll();
      return all.filter((u) => u.isActive && u.roles.includes("SUPER_ADMIN")).length;
    },

    async createWithRole(input: CreateUserInput, assignedBy: string): Promise<ManagedUserSummary> {
      const db = getDb();
      return db.transaction(async (tx) => {
        const [roleRow] = await tx
          .select({ id: roles.id, code: roles.code })
          .from(roles)
          .where(eq(roles.code, input.role))
          .limit(1);

        if (!roleRow) {
          throw new ConflictError(`Role '${input.role}' is not seeded in PostgreSQL.`);
        }

        const existingByEmail = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, input.email))
          .limit(1);
        if (existingByEmail.length > 0) {
          throw new ConflictError("A user with this email already exists.");
        }

        const existingByUid = await tx
          .select({ id: users.id })
          .from(users)
          .where(eq(users.identityUid, input.identityUid))
          .limit(1);
        if (existingByUid.length > 0) {
          throw new ConflictError("A user with this Firebase UID already exists.");
        }

        const [created] = await tx
          .insert(users)
          .values({
            identityUid: input.identityUid,
            email: input.email,
            fullName: input.fullName,
            department: input.department ?? null,
            emailVerified: input.emailVerified,
            isActive: true,
          })
          .returning({
            id: users.id,
            identityUid: users.identityUid,
            email: users.email,
            fullName: users.fullName,
            department: users.department,
            isActive: users.isActive,
            emailVerified: users.emailVerified,
            lastLoginAt: users.lastLoginAt,
            createdAt: users.createdAt,
          });

        if (!created) {
          throw new Error("Failed to insert user record.");
        }

        await tx.insert(userRoles).values({
          userId: created.id,
          roleId: roleRow.id,
          assignedBy,
        });

        return { ...created, roles: [input.role] };
      });
    },

    async replaceRole(
      userId: string,
      role: RoleCode,
      assignedBy: string,
    ): Promise<ManagedUserSummary> {
      const db = getDb();
      await db.transaction(async (tx) => {
        const [roleRow] = await tx
          .select({ id: roles.id })
          .from(roles)
          .where(eq(roles.code, role))
          .limit(1);
        if (!roleRow) {
          throw new ConflictError(`Role '${role}' is not seeded in PostgreSQL.`);
        }
        await tx.delete(userRoles).where(eq(userRoles.userId, userId));
        await tx.insert(userRoles).values({
          userId,
          roleId: roleRow.id,
          assignedBy,
        });
        await tx.update(users).set({ updatedAt: new Date() }).where(eq(users.id, userId));
      });

      const updated = await this.findById(userId);
      if (!updated) throw new NotFoundError("User not found.");
      return updated;
    },

    async updateStatusAndDepartment(
      userId: string,
      patch: { isActive?: boolean; department?: string | null },
    ): Promise<ManagedUserSummary> {
      const db = getDb();
      await db
        .update(users)
        .set({
          ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}),
          ...(patch.department !== undefined ? { department: patch.department } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, userId));

      const updated = await this.findById(userId);
      if (!updated) throw new NotFoundError("User not found.");
      return updated;
    },
  };
}
