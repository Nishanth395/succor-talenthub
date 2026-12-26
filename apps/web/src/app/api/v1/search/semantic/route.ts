import { NextResponse } from "next/server";
import { createAiServiceClient } from "@/lib/ai/client";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAiService,
  createDrizzleAiRepository,
  semanticSearchQuerySchema,
} from "@/modules/ai";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = semanticSearchQuerySchema.safeParse({
      q: url.searchParams.get("q") ?? "",
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid semantic search query.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const env = getServerEnv();
    const service = createAiService({
      repository: createDrizzleAiRepository(),
      aiClient: createAiServiceClient(env),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const result = await service.semanticSearch(actor, parsed.data, requestId);
    return NextResponse.json(
      {
        data: result.hits,
        meta: {
          requestId,
          model: result.model,
          assistiveOnly: true,
        },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500 && status !== 503) {
      logServerError("Semantic search GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
