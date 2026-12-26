import { NextResponse } from "next/server";
import { and, eq, ilike, inArray, isNull, or } from "drizzle-orm";
import { authorize } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { ROLES, type RoleCode } from "@/lib/constants/roles";
import { getDb } from "@/lib/db";
import { roles, userRoles, users } from "@/lib/db/schema";
import { ForbiddenError, getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Minimal read-only user picker endpoint for assignment & membership dropdowns.
 * Allowed strictly for MANAGER (`jobs:assign`) and SUPER_ADMIN (`accounts:manage_team` / `users:manage`).
 * Exposes only non-sensitive directory metadata (`id`, `fullName`, `email`, `roles`).
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const allowed =
      authorize(actor, "jobs:assign") ||
      authorize(actor, "accounts:manage_team") ||
      authorize(actor, "users:manage");
    if (!allowed) {
      throw new ForbiddenError("You do not have permission to list user options.");
    }

    const url = new URL(request.url);
    const q = url.searchParams.get("q")?.trim().slice(0, 100) ?? "";
    const roleFilterRaw = url.searchParams.get("role")?.trim().toUpperCase();
    const roleFilter: RoleCode | null =
      roleFilterRaw && (ROLES as readonly string[]).includes(roleFilterRaw)
        ? (roleFilterRaw as RoleCode)
        : null;

    const db = getDb();
    const conditions = [isNull(users.deletedAt), eq(users.isActive, true)];
    if (q) {
      const pattern = `%${q}%`;
      const searchOr = or(ilike(users.fullName, pattern), ilike(users.email, pattern));
      if (searchOr) conditions.push(searchOr);
    }

    const userRows = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
      })
      .from(users)
      .where(and(...conditions))
      .orderBy(users.fullName)
      .limit(100);

    if (userRows.length === 0) {
      return NextResponse.json(
        { data: [], meta: { requestId } },
        { headers: { "X-Request-Id": requestId } },
      );
    }

    const ids = userRows.map((u) => u.id);
    const roleRows = await db
      .select({ userId: userRoles.userId, code: roles.code })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(inArray(userRoles.userId, ids));

    const roleMap = new Map<string, string[]>();
    for (const r of roleRows) {
      const list = roleMap.get(r.userId) ?? [];
      list.push(r.code);
      roleMap.set(r.userId, list);
    }

    const items = userRows
      .map((u) => ({
        id: u.id,
        fullName: u.fullName,
        email: u.email,
        roles: roleMap.get(u.id) ?? [],
      }))
      .filter((u) => (roleFilter ? u.roles.includes(roleFilter) : true));

    return NextResponse.json(
      { data: items, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("User options GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
