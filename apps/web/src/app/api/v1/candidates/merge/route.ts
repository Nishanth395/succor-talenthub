import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import {
  createCandidatesService,
  createDrizzleCandidatesRepository,
  mergeCandidatesSchema,
} from "@/modules/candidates";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = mergeCandidatesSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid candidate merge payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createCandidatesService({
      repository: createDrizzleCandidatesRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const summary = await service.mergeCandidates(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: summary, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
