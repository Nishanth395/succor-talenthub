import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createDrizzleMatchingRepository, createMatchingService } from "@/modules/matching";

export const dynamic = "force-dynamic";

const jobIdSchema = z.string().uuid();

export async function GET(request: Request, context: { params: Promise<{ jobId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { jobId } = await context.params;
    const id = jobIdSchema.safeParse(jobId);
    if (!id.success) {
      throw new ValidationError("Invalid jobId parameter.");
    }

    const url = new URL(request.url);
    const benchOnly = url.searchParams.get("benchOnly") !== "false";
    const limitRaw = Number(url.searchParams.get("limit") ?? 15);
    const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(Math.trunc(limitRaw), 1), 50) : 15;

    const service = createMatchingService({
      repository: createDrizzleMatchingRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const result = await service.evaluateMatches(
      actor,
      {
        jobId: id.data,
        benchOnly,
        includeAiExplanation: false,
        limit,
      },
      requestId,
    );
    return NextResponse.json(
      { data: result, meta: { requestId, requiresHumanReview: true } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Job bench matches GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
