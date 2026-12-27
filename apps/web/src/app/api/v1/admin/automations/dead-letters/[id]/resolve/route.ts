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
} from "@/modules/automations";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) throw new ValidationError("Invalid dead-letter id parameter.");

    const env = getServerEnv();
    const service = createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry: createDefaultDiagnosticRegistry(),
      auditWriter: createDrizzleAuditLogWriter(),
      executionMode: env.AUTOMATION_EXECUTION_MODE,
    });
    const resolved = await service.resolveDeadLetter(actor, parsedId.data, requestId);
    return NextResponse.json(
      { data: resolved, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation dead-letter resolve POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
