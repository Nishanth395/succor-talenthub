import { NextResponse } from "next/server";
import { z } from "zod";
import { createAiServiceClient } from "@/lib/ai/client";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { applyParseReviewSchema, createAiService, createDrizzleAiRepository } from "@/modules/ai";

export const dynamic = "force-dynamic";

const resumeVersionIdSchema = z.string().uuid();

function buildService() {
  return createAiService({
    repository: createDrizzleAiRepository(),
    aiClient: createAiServiceClient(getServerEnv()),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(
  request: Request,
  context: { params: Promise<{ resumeVersionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { resumeVersionId } = await context.params;
    const id = resumeVersionIdSchema.safeParse(resumeVersionId);
    if (!id.success) throw new ValidationError("Invalid resumeVersionId parameter.");

    const review = await buildService().getParseReview(actor, id.data);
    return NextResponse.json(
      { data: review, meta: { requestId, requiresHumanReview: true } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Resume parse review GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(
  request: Request,
  context: { params: Promise<{ resumeVersionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { resumeVersionId } = await context.params;
    const id = resumeVersionIdSchema.safeParse(resumeVersionId);
    if (!id.success) throw new ValidationError("Invalid resumeVersionId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = applyParseReviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid parse review decision.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const updated = await buildService().applyParseReview(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Resume parse review POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
