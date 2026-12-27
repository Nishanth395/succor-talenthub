import { NextResponse } from "next/server";
import { assertAuthorized } from "@/lib/auth/authorize";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationsService,
  createDrizzleAutomationsRepository,
  triggerAutomationRunSchema,
} from "@/modules/automations";
import { createRuntimeAutomationRegistry } from "@/modules/automations/runtime-registry";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

function buildService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  const notificationsDeps = {
    repository: createDrizzleNotificationsRepository(),
    auditWriter,
    emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
  };
  return {
    env,
    service: createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry: createRuntimeAutomationRegistry({ auditWriter, notificationsDeps }),
      auditWriter,
      executionMode: env.AUTOMATION_EXECUTION_MODE,
      notificationsDeps,
    }),
  };
}

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { env, service } = buildService();
    const runs = await service.listRuns(actor, 50);
    return NextResponse.json(
      { data: runs, meta: { requestId, executionMode: env.AUTOMATION_EXECUTION_MODE } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation runs GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    assertAuthorized(actor, "admin:system");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = triggerAutomationRunSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid manual dry-run payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const { env, service } = buildService();
    const idempotencyKey =
      parsed.data.idempotencyKey ?? `manual:${parsed.data.jobKey}:${crypto.randomUUID()}`;
    const result = await service.executeJob({
      jobKey: parsed.data.jobKey,
      idempotencyKey,
      executionType: "DRY_RUN",
      payload: parsed.data.payload,
      triggeredBy: actor.userId,
      triggeredByRole: actor.roles[0] ?? null,
      maxAttempts: parsed.data.maxAttempts,
      requestId,
    });
    return NextResponse.json(
      { data: result, meta: { requestId, executionMode: env.AUTOMATION_EXECUTION_MODE } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation manual run POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
