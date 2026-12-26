import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createDrizzleHrRepository, createHrService, updateOnboardingSchema } from "@/modules/hr";

export const dynamic = "force-dynamic";

const onboardingIdSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ onboardingId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { onboardingId } = await context.params;
    const id = onboardingIdSchema.safeParse(onboardingId);
    if (!id.success) throw new ValidationError("Invalid onboardingId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateOnboardingSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid onboarding update.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = createHrService({
      repository: createDrizzleHrRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const updated = await service.updateOnboarding(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Onboarding PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
