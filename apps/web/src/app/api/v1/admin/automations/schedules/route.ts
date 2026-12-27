import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationScheduleSchema,
  createAutomationsService,
  createDrizzleAutomationsRepository,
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
    const schedules = await service.listSchedules(actor);
    return NextResponse.json(
      {
        data: {
          schedules,
          registeredHandlers: service.listRegisteredHandlers(),
        },
        meta: { requestId, executionMode: env.AUTOMATION_EXECUTION_MODE },
      },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation schedules GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createAutomationScheduleSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid automation schedule payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const { service } = buildService();
    const created = await service.createSchedule(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: created, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Automation schedules POST failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
