import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createDrizzlePipelineRepository, createPipelineService } from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const submissionIdSchema = z.string().uuid();

export async function GET(
  request: Request,
  context: { params: Promise<{ submissionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { submissionId } = await context.params;
    const id = submissionIdSchema.safeParse(submissionId);
    if (!id.success) throw new ValidationError("Invalid submissionId parameter.");

    const service = createPipelineService({
      repository: createDrizzlePipelineRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const detail = await service.getSubmissionDetail(actor, id.data);
    return NextResponse.json(
      { data: detail, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Submission GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
