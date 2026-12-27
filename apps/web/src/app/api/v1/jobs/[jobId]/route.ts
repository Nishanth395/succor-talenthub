import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { buildJobAlertsService } from "@/modules/job-alerts/http";
import { createDrizzleJobsRepository, createJobsService, updateJobSchema } from "@/modules/jobs";

export const dynamic = "force-dynamic";

const jobIdSchema = z.string().uuid();

function buildService() {
  return createJobsService({
    repository: createDrizzleJobsRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
    onRequirementActivatedOrUpdated: async ({ jobId, actorId, requestId }) => {
      await buildJobAlertsService().evaluateJobAlerts({
        jobId,
        actorId,
        requestId,
      });
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { jobId } = await context.params;
    const id = jobIdSchema.safeParse(jobId);
    if (!id.success) throw new ValidationError("Invalid jobId parameter.");

    const job = await buildService().getJob(actor, id.data);
    return NextResponse.json(
      { data: job, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { jobId } = await context.params;
    const id = jobIdSchema.safeParse(jobId);
    if (!id.success) throw new ValidationError("Invalid jobId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateJobSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid job update.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const updated = await buildService().updateJob(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Job PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
