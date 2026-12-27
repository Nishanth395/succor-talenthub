import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { reviewJobAlertSchema } from "@/modules/job-alerts";
import { buildJobAlertsService } from "@/modules/job-alerts/http";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid job alert id parameter.");
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = reviewJobAlertSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError("Invalid job alert review payload.");
    }
    const service = buildJobAlertsService();
    const updated = await service.reviewAlert(actor, parsedId.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job alert review POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
