import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationsService,
  createDefaultDiagnosticRegistry,
  createDrizzleAutomationsRepository,
} from "@/modules/automations";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const onlyUnresolved = url.searchParams.get("unresolved") === "true";

    const env = getServerEnv();
    const service = createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry: createDefaultDiagnosticRegistry(),
      auditWriter: createDrizzleAuditLogWriter(),
      executionMode: env.AUTOMATION_EXECUTION_MODE,
    });
    const items = await service.listDeadLetters(actor, onlyUnresolved);
    return NextResponse.json(
      { data: items, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation dead-letters GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
