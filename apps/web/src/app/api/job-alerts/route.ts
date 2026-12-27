import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildJobAlertsService } from "@/modules/job-alerts/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawLimit = Number(new URL(request.url).searchParams.get("limit") ?? "100");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(1, Math.floor(rawLimit)), 200)
      : 100;
    const service = buildJobAlertsService();
    const rows = await service.listAlerts(actor, limit);
    return NextResponse.json(
      { data: rows, meta: { requestId, count: rows.length } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job alerts GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
