import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzlePipelineRepository,
  createInterviewSchema,
  createPipelineService,
} from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const submissionIdSchema = z.string().uuid();

function buildService() {
  return createPipelineService({
    repository: createDrizzlePipelineRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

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

    const interviews = await buildService().listInterviews(actor, id.data);
    return NextResponse.json(
      { data: interviews, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Submission interviews GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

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
    const parsed = createInterviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid interview payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const created = await buildService().scheduleInterview(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: created, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Submission interviews POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
