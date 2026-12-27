import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { recordPaymentTransactionSchema } from "@/modules/vendors-payments";
import { buildVendorsPaymentsService } from "@/modules/vendors-payments/http";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid payment id parameter.");
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = recordPaymentTransactionSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid payment transaction payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }
    const service = buildVendorsPaymentsService();
    const res = await service.recordTransaction(actor, parsedId.data, parsed.data, requestId);
    return NextResponse.json(
      { data: res, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Payment transaction POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
