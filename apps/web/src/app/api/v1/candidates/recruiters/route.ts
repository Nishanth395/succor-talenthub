import { NextResponse } from "next/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getDb } from "@/lib/db";
import { roles, userRoles, users } from "@/lib/db/schema";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Minimal recruiter/uploader picker endpoint for candidate pool attribution filters.
 * Gated strictly to unrestricted `candidates:read` (RECRUITER, MANAGER, SUPER_ADMIN).
 * Exposes only non-sensitive directory labels (`id`, `fullName`, `email`).
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "candidates:read", { submittedToAccountIds: [] });

    const db = getDb();
    const roleRows = await db
      .select({ userId: userRoles.userId })
      .from(userRoles)
      .innerJoin(roles, eq(userRoles.roleId, roles.id))
      .where(inArray(roles.code, ["RECRUITER", "MANAGER", "SUPER_ADMIN"]));

    const eligibleIds = Array.from(new Set(roleRows.map((r) => r.userId)));
    if (eligibleIds.length === 0) {
      return NextResponse.json(
        { data: [], meta: { requestId } },
        { headers: { "X-Request-Id": requestId } },
      );
    }

    const items = await db
      .select({
        id: users.id,
        fullName: users.fullName,
        email: users.email,
      })
      .from(users)
      .where(and(inArray(users.id, eligibleIds), eq(users.isActive, true), isNull(users.deletedAt)))
      .orderBy(users.fullName)
      .limit(100);

    return NextResponse.json(
      { data: items, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Candidate recruiters picker failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
