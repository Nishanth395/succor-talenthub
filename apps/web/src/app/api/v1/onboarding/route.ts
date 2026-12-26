import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createDrizzleHrRepository, createHrService, createOnboardingSchema } from "@/modules/hr";

export const dynamic = "force-dynamic";

function buildService() {
  return createHrService({
    repository: createDrizzleHrRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const items = await buildService().listOnboarding(actor);
    return NextResponse.json(
      { data: items, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Onboarding GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createOnboardingSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid onboarding payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const created = await buildService().createOnboarding(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: created, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Onboarding POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
