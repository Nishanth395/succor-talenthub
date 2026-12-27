import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
  createNotificationsService,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const env = getServerEnv();
    const service = createNotificationsService({
      repository: createDrizzleNotificationsRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    });

    const updatedCount = await service.markAllOwnRead(actor, requestId);
    return NextResponse.json(
      { data: { updatedCount }, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Notifications read-all POST failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
