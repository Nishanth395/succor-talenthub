import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleMatchingRepository,
  createMatchingService,
  resourceSearchQuerySchema,
} from "@/modules/matching";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = resourceSearchQuerySchema.safeParse({
      q: url.searchParams.get("q") ?? undefined,
      booleanQuery: url.searchParams.get("booleanQuery") ?? undefined,
      primaryTech: url.searchParams.get("primaryTech") ?? undefined,
      secondaryTech: url.searchParams.get("secondaryTech") ?? undefined,
      minExperience: url.searchParams.get("minExperience") ?? undefined,
      maxExperience: url.searchParams.get("maxExperience") ?? undefined,
      experienceBand: url.searchParams.get("experienceBand") ?? undefined,
      employmentPreferences: url.searchParams.get("employmentPreferences") ?? undefined,
      availabilityStatus: url.searchParams.get("availabilityStatus") ?? undefined,
      isBench: url.searchParams.get("isBench") ?? undefined,
      location: url.searchParams.get("location") ?? undefined,
      sortBy: url.searchParams.get("sortBy") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid resource search query.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createMatchingService({
      repository: createDrizzleMatchingRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const result = await service.searchResources(actor, parsed.data);
    return NextResponse.json(
      {
        data: result.items,
        meta: {
          requestId,
          count: result.items.length,
          booleanWarnings: result.booleanWarnings,
        },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Resource inventory search failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
