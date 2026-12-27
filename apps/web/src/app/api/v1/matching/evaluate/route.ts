import { NextResponse } from "next/server";
import { createAiServiceClient } from "@/lib/ai/client";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleMatchingRepository,
  createMatchingService,
  matchCandidatesRequestSchema,
} from "@/modules/matching";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = matchCandidatesRequestSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid matching request payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const env = getServerEnv();
    const service = createMatchingService({
      repository: createDrizzleMatchingRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
      aiClient: createAiServiceClient(env),
    });

    const result = await service.evaluateMatches(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: result, meta: { requestId, requiresHumanReview: true } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Matching evaluate failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
