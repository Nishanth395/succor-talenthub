import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createConfirmationRequestSchema,
  createDrizzleInterviewConfirmationsRepository,
  createInterviewConfirmationsService,
} from "@/modules/interview-confirmations";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";
import { createDrizzlePipelineRepository } from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const interviewIdSchema = z.string().uuid();

function buildService() {
  const env = getServerEnv();
  const auditWriter = createDrizzleAuditLogWriter();
  const pipelineRepo = createDrizzlePipelineRepository();
  return createInterviewConfirmationsService({
    repository: createDrizzleInterviewConfirmationsRepository(),
    auditWriter,
    notificationsDeps: {
      repository: createDrizzleNotificationsRepository(),
      auditWriter,
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    },
    getAssignedUserIds: async (jobId) => {
      const ctx = await pipelineRepo.getJobAuthContext(jobId);
      return ctx?.assignedUserIds ?? [];
    },
  });
}

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = interviewIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError("Invalid interview id parameter.");
    }

    const service = buildService();
    const result = await service.getConfirmationDetails(actor, parsedId.data);
    return NextResponse.json(
      { data: result, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Interview confirmation GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = interviewIdSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError("Invalid interview id parameter.");
    }

    const rawBody: unknown = await request.json().catch(() => ({}));
    const parsed = createConfirmationRequestSchema.safeParse(rawBody ?? {});
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid confirmation request payload.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const service = buildService();
    const result = await service.requestConfirmation(actor, parsedId.data, parsed.data, requestId);
    return NextResponse.json(
      { data: result, meta: { requestId } },
      {
        status: result.created ? 201 : 200,
        headers: { "X-Request-Id": requestId },
      },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Interview confirmation POST failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
