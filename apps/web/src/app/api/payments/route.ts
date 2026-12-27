import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createPaymentSchema, paymentReportsQuerySchema } from "@/modules/vendors-payments";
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
    if (!parsed.success) throw new ValidationError("Invalid payment filters.");
    const service = buildVendorsPaymentsService();
    const rows = await service.listPayments(actor, parsed.data);
    return NextResponse.json(
      { data: rows, meta: { requestId, count: rows.length } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Payments GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createPaymentSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid payment obligation payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }
    const service = buildVendorsPaymentsService();
    const result = await service.createPayment(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: result, meta: { requestId } },
      { status: result.created ? 201 : 200, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Payments POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
