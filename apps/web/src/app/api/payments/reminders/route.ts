import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildVendorsPaymentsService } from "@/modules/vendors-payments/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawLimit = Number(new URL(request.url).searchParams.get("limit") ?? "100");
    const limit = Number.isFinite(rawLimit)
      ? Math.min(Math.max(1, Math.floor(rawLimit)), 200)
      : 100;
    const service = buildVendorsPaymentsService();
    const events = await service.listReminders(actor, limit);
    return NextResponse.json(
      { data: events, meta: { requestId, count: events.length } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Payment reminders GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
