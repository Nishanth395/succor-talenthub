import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import {
  createCandidatesService,
  createDrizzleCandidatesRepository,
  duplicateCheckSchema,
} from "@/modules/candidates";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = duplicateCheckSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid duplicate check payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createCandidatesService({
      repository: createDrizzleCandidatesRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const matches = await service.checkDuplicates(actor, parsed.data);
    return NextResponse.json(
      { data: matches, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
