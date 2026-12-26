import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleIntegrationsRepository,
  createIntegrationsService,
  updateConnectionStatusSchema,
} from "@/modules/integrations";

export const dynamic = "force-dynamic";

const connectionIdSchema = z.string().uuid();

function buildService() {
  return createIntegrationsService({
    repository: createDrizzleIntegrationsRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
    env: getServerEnv(),
  });
}

export async function PATCH(
  request: Request,
  context: { params: Promise<{ connectionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { connectionId } = await context.params;
    const id = connectionIdSchema.safeParse(connectionId);
    if (!id.success) throw new ValidationError("Invalid connectionId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateConnectionStatusSchema.safeParse(rawBody);
    if (!parsed.success) throw new ValidationError("Invalid syncStatus.");

    const updated = await buildService().updateStatus(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Integration PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function DELETE(
  request: Request,
  context: { params: Promise<{ connectionId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { connectionId } = await context.params;
    const id = connectionIdSchema.safeParse(connectionId);
    if (!id.success) throw new ValidationError("Invalid connectionId parameter.");

    await buildService().disconnect(actor, id.data, requestId);
    return new NextResponse(null, { status: 204, headers: { "X-Request-Id": requestId } });
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Integration DELETE failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
