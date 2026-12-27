import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleInterviewConfirmationsRepository,
  createInterviewConfirmationsService,
} from "@/modules/interview-confirmations";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
} from "@/modules/notifications";
import {
  createDrizzlePipelineRepository,
  createPipelineService,
  updateInterviewSchema,
} from "@/modules/pipeline";

export const dynamic = "force-dynamic";

const interviewIdSchema = z.string().uuid();

export async function PATCH(
  request: Request,
  context: { params: Promise<{ interviewId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { interviewId } = await context.params;
    const id = interviewIdSchema.safeParse(interviewId);
    if (!id.success) throw new ValidationError("Invalid interviewId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateInterviewSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid interview update.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const pipelineRepo = createDrizzlePipelineRepository();
    const auditWriter = createDrizzleAuditLogWriter();
    const existing = await pipelineRepo.findInterviewById(id.data);

    const service = createPipelineService({
      repository: pipelineRepo,
      auditWriter,
    });
    const updated = await service.updateInterview(actor, id.data, parsed.data, requestId);

    const env = getServerEnv();
    const confirmationService = createInterviewConfirmationsService({
      repository: createDrizzleInterviewConfirmationsRepository(),
      auditWriter,
      notificationsDeps: {
        repository: createDrizzleNotificationsRepository(),
        auditWriter,
        emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
      },
    });

    if (parsed.data.outcome === "CANCELLED" && existing?.outcome !== "CANCELLED") {
      await confirmationService.handleInterviewCancelled({
        interviewId: id.data,
        actorId: actor.userId,
        requestId,
      });
    } else if (
      parsed.data.scheduledAt &&
      existing &&
      new Date(parsed.data.scheduledAt).getTime() !== existing.scheduledAt.getTime()
    ) {
      await confirmationService.handleInterviewRescheduled({
        interviewId: id.data,
        newScheduledAt: new Date(parsed.data.scheduledAt),
        actorId: actor.userId,
        requestId,
      });
    }

    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Interview PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
