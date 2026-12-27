import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildVendorsPaymentsService } from "@/modules/vendors-payments/http";

export const dynamic = "force-dynamic";

/**
 * Strictly managed-account client-facing billing summary for ACCOUNT_TEAM
 * (plus HR/SUPER_ADMIN). Never returns vendor pay rates, vendor invoices,
 * tax IDs, or internal margins.
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const service = buildVendorsPaymentsService();
    const rows = await service.getAccountBillingSummary(actor);
    return NextResponse.json(
      { data: rows, meta: { requestId, count: rows.length } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Account billing summary GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
