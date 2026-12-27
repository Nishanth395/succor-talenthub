import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleMatchingRepository,
  createMatchingService,
  createMatchReviewSchema,
} from "@/modules/matching";

export const dynamic = "force-dynamic";

const listQuerySchema = z.object({
  jobId: z.string().uuid().optional(),
  candidateId: z.string().uuid().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = listQuerySchema.safeParse({
      jobId: url.searchParams.get("jobId") ?? undefined,
      candidateId: url.searchParams.get("candidateId") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError("Invalid review query parameters.");
    }

    const service = createMatchingService({
      repository: createDrizzleMatchingRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const reviews = await service.listMatchReviews(actor, parsed.data);
    return NextResponse.json(
      { data: reviews, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Match reviews GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createMatchReviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid match review payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createMatchingService({
      repository: createDrizzleMatchingRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const saved = await service.recordMatchReview(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: saved, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Match review POST failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
