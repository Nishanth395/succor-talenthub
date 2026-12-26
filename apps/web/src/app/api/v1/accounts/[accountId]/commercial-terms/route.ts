import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAccountsService,
  createDrizzleAccountsRepository,
  upsertCommercialTermsSchema,
} from "@/modules/accounts";

export const dynamic = "force-dynamic";

const accountIdSchema = z.string().uuid();

function buildService() {
  return createAccountsService({
    repository: createDrizzleAccountsRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

export async function GET(request: Request, context: { params: Promise<{ accountId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { accountId } = await context.params;
    const id = accountIdSchema.safeParse(accountId);
    if (!id.success) throw new ValidationError("Invalid accountId parameter.");

    const terms = await buildService().getCommercialTerms(actor, id.data);
    return NextResponse.json(
      { data: terms, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Commercial terms GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ accountId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { accountId } = await context.params;
    const id = accountIdSchema.safeParse(accountId);
    if (!id.success) throw new ValidationError("Invalid accountId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = upsertCommercialTermsSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "Invalid commercial terms.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const saved = await buildService().upsertCommercialTerms(
      actor,
      id.data,
      parsed.data,
      requestId,
    );
    return NextResponse.json(
      { data: saved, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Commercial terms PUT failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
