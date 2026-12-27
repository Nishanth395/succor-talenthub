import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationsService,
  createDefaultDiagnosticRegistry,
  createDrizzleAutomationsRepository,
  updateAutomationScheduleSchema,
} from "@/modules/automations";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid schedule id parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateAutomationScheduleSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid schedule update payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const env = getServerEnv();
    const service = createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry: createDefaultDiagnosticRegistry(),
      auditWriter: createDrizzleAuditLogWriter(),
      executionMode: env.AUTOMATION_EXECUTION_MODE,
    });
    const updated = await service.updateSchedule(actor, parsedId.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation schedule PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
