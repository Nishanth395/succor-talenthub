import { NextResponse } from "next/server";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationsService,
  createDrizzleAutomationsRepository,
  internalRunPayloadSchema,
  verifySchedulerOidcRequest,
} from "@/modules/automations";
import {
  createPhaseD3AutomationRegistry,
  INTERVIEW_REMINDERS_JOB_KEY,
} from "@/modules/interview-confirmations";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

/**
 * Internal Cloud Scheduler / Cloud Tasks trigger for Phase D3 interview confirmation reminders.
 * Strictly reuses D2 Google Cloud OIDC verification with allowlisted service accounts.
 * Ordinary Firebase user sessions are NEVER accepted.
 */
export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const env = getServerEnv();
    const caller = await verifySchedulerOidcRequest({
      authorizationHeader: request.headers.get("authorization"),
      env,
    });

    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = internalRunPayloadSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid internal automation execution payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const auditWriter = createDrizzleAuditLogWriter();
    const registry = createPhaseD3AutomationRegistry({
      auditWriter,
      notificationsDeps: {
        repository: createDrizzleNotificationsRepository(),
        auditWriter,
        emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
      },
    });

    const service = createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry,
      auditWriter,
      executionMode: env.AUTOMATION_EXECUTION_MODE,
    });

    const idempotencyKey =
      parsed.data.idempotencyKey ??
      `oidc:${INTERVIEW_REMINDERS_JOB_KEY}:${new Date().toISOString().slice(0, 16)}`;

    const result = await service.executeJob({
      jobKey: INTERVIEW_REMINDERS_JOB_KEY,
      idempotencyKey,
      executionType: "SCHEDULED",
      payload: {
        ...parsed.data.payload,
        invokedByServiceAccount: caller.email,
      },
      triggeredBy: null,
      maxAttempts: parsed.data.maxAttempts,
      requestId,
    });

    return NextResponse.json(
      { data: result, meta: { requestId, executionMode: env.AUTOMATION_EXECUTION_MODE } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Internal interview confirmation reminder run failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
