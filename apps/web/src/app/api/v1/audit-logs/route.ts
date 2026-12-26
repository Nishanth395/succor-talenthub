import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAuditService,
  createDrizzleAuditRepository,
  listAuditLogsQuerySchema,
} from "@/modules/audit";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = listAuditLogsQuerySchema.safeParse({
      entityType: url.searchParams.get("entityType") ?? undefined,
      action: url.searchParams.get("action") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
      cursor: url.searchParams.get("cursor") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid audit query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const result = await createAuditService(createDrizzleAuditRepository()).listLogs(
      actor,
      parsed.data,
    );
    return NextResponse.json(
      {
        data: result.items,
        pagination: {
          mode: "cursor",
          limit: parsed.data.limit,
          nextCursor: result.nextCursor,
          hasMore: result.nextCursor !== null,
        },
        meta: { requestId, scope: result.scope },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Audit logs GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
