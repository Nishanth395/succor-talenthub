import { NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import {
  getOrCreateRequestId,
  NotFoundError,
  toErrorEnvelope,
  ValidationError,
} from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleVendorsPaymentsRepository,
  updateInvoiceApprovalSchema,
} from "@/modules/vendors-payments";
import { buildVendorsPaymentsService } from "@/modules/vendors-payments/http";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "finance:read");
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid invoice id parameter.");
    const inv = await createDrizzleVendorsPaymentsRepository().findInvoiceById(parsedId.data);
    if (!inv) throw new NotFoundError("Invoice not found.");
    return NextResponse.json(
      { data: inv, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Invoice GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid invoice id parameter.");
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateInvoiceApprovalSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid invoice approval payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }
    const service = buildVendorsPaymentsService();
    const updated = await service.updateInvoiceApproval(
      actor,
      parsedId.data,
      parsed.data,
      requestId,
    );
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Invoice approval POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
