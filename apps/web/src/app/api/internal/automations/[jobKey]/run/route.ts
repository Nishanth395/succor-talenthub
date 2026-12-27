import { NextResponse } from "next/server";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAutomationsService,
  createDrizzleAutomationsRepository,
  internalRunPayloadSchema,
  JOB_KEY_RE,
  verifySchedulerOidcRequest,
} from "@/modules/automations";
import { createRuntimeAutomationRegistry } from "@/modules/automations/runtime-registry";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

/**
 * Internal Cloud Scheduler / Cloud Tasks execution endpoint.
 * Strictly requires a verified Google Cloud OIDC Bearer identity token from an
 * allowlisted service account. Ordinary Firebase user session cookies are NEVER accepted.
 */
export async function POST(request: Request, context: { params: Promise<{ jobKey: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const env = getServerEnv();
    const caller = await verifySchedulerOidcRequest({
      authorizationHeader: request.headers.get("authorization"),
      env,
    });

    const { jobKey } = await context.params;
    if (!JOB_KEY_RE.test(jobKey)) {
      throw new ValidationError("Invalid automation jobKey parameter.");
    }

    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = internalRunPayloadSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid internal automation execution payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const auditWriter = createDrizzleAuditLogWriter();
    const notificationsDeps = {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    };

    const service = createAutomationsService({
      repository: createDrizzleAutomationsRepository(),
      registry: createRuntimeAutomationRegistry({ auditWriter, notificationsDeps }),
      auditWriter,
      executionMode: env.AUTOMATION_EXECUTION_MODE,
      notificationsDeps,
    });

    const idempotencyKey =
      parsed.data.idempotencyKey ?? `oidc:${jobKey}:${new Date().toISOString().slice(0, 16)}`;

    const result = await service.executeJob({
      jobKey,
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
      logServerError("Internal automation run failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
