import { NextResponse } from "next/server";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createDrizzleIntegrationsRepository,
  createIntegrationsService,
  providerSlugSchema,
  slugToProvider,
} from "@/modules/integrations";

export const dynamic = "force-dynamic";

export async function POST(request: Request, context: { params: Promise<{ provider: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { provider } = await context.params;
    const slug = providerSlugSchema.safeParse(provider);
    if (!slug.success) throw new ValidationError("Provider must be 'google' or 'microsoft'.");

    const service = createIntegrationsService({
      repository: createDrizzleIntegrationsRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
      env: getServerEnv(),
    });
    const data = await service.initiateConnect(actor, slugToProvider(slug.data), requestId);
    return NextResponse.json(
      { data, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500 && status !== 503) {
      logServerError("Integration connect POST failed", requestId, err);
    }
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
