import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleNotificationsRepository,
  createEmailTransport,
  createNotificationsService,
  listNotificationsQuerySchema,
} from "@/modules/notifications";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const url = new URL(request.url);
    const parsed = listNotificationsQuerySchema.safeParse({
      unreadOnly: url.searchParams.get("unreadOnly") ?? undefined,
      includeArchived: url.searchParams.get("includeArchived") ?? undefined,
      category: url.searchParams.get("category") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid notification query parameters.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const env = getServerEnv();
    const service = createNotificationsService({
      repository: createDrizzleNotificationsRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
      emailTransport: createEmailTransport(env.EMAIL_DELIVERY_MODE),
    });

    const items = await service.listOwnNotifications(actor, parsed.data);
    return NextResponse.json(
      { data: items, meta: { requestId, emailDeliveryMode: env.EMAIL_DELIVERY_MODE } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Notifications GET failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
