import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzlePipelineRepository,
  createPipelineService,
  transitionStageSchema,
} from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const submissionIdSchema = z.string().uuid();

export async function POST(
  request: Request,
  context: { params: Promise<{ submissionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { submissionId } = await context.params;
    const id = submissionIdSchema.safeParse(submissionId);
    if (!id.success) throw new ValidationError("Invalid submissionId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = transitionStageSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid stage transition payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createPipelineService({
      repository: createDrizzlePipelineRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const result = await service.transitionStage(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: result.submission, meta: { requestId, fromStage: result.fromStage } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Submission stage POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
