import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
  createNotificationsService,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { id } = await context.params;
    const parsedId = idSchema.safeParse(id);
    if (!parsedId.success) {
      throw new ValidationError("Invalid notification id parameter.");
    }

    const env = getServerEnv();
    const service = createNotificationsService({
      repository: createDrizzleNotificationsRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    });

    const updated = await service.markOwnRead(actor, parsedId.data);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Notification mark-read PATCH failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
