import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzlePipelineRepository,
  createPipelineService,
  updateInterviewSchema,
} from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const interviewIdSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ interviewId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { interviewId } = await context.params;
    const id = interviewIdSchema.safeParse(interviewId);
    if (!id.success) throw new ValidationError("Invalid interviewId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateInterviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid interview update.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createPipelineService({
      repository: createDrizzlePipelineRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const updated = await service.updateInterview(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Interview PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
