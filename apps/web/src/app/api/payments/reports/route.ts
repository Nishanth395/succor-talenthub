import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { paymentReportsQuerySchema } from "@/modules/vendors-payments";
import { buildVendorsPaymentsService } from "@/modules/vendors-payments/http";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const sp = new URL(request.url).searchParams;
    const parsed = paymentReportsQuerySchema.safeParse({
      vendorId: sp.get("vendorId") ?? undefined,
      accountId: sp.get("accountId") ?? undefined,
      candidateId: sp.get("candidateId") ?? undefined,
      jobId: sp.get("jobId") ?? undefined,
      assignmentId: sp.get("assignmentId") ?? undefined,
      invoiceId: sp.get("invoiceId") ?? undefined,
      status: sp.get("status") ?? undefined,
      currency: sp.get("currency") ?? undefined,
      dueDateFrom: sp.get("dueDateFrom") ?? undefined,
      dueDateTo: sp.get("dueDateTo") ?? undefined,
    });
    if (!parsed.success) throw new ValidationError("Invalid payment report query parameters.");
    const service = buildVendorsPaymentsService();
    const report = await service.getReports(actor, parsed.data);
    return NextResponse.json(
      { data: report, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Payment reports GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
