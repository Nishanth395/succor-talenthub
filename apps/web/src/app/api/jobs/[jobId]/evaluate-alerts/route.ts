import { NextResponse } from "next/server";
import { z } from "zod";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildJobAlertsService } from "@/modules/job-alerts/http";

export const dynamic = "force-dynamic";

const jobIdSchema = z.string().uuid();

export async function POST(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "job_alerts:manage");
    const { jobId } = await context.params;
    const parsedId = jobIdSchema.safeParse(jobId);
    if (!parsedId.success) throw new ValidationError("Invalid jobId parameter.");
    const service = buildJobAlertsService();
    const summary = await service.evaluateJobAlerts({
      jobId: parsedId.data,
      actorId: actor.userId,
      requestId,
    });
    return NextResponse.json(
      { data: summary, meta: { requestId, mode: "DRY_RUN" } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Evaluate job alerts POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
