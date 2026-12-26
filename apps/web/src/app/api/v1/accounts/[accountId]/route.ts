import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import {
  createAccountsService,
  createDrizzleAccountsRepository,
  updateAccountSchema,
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

    const account = await buildService().getAccount(actor, id.data);
    return NextResponse.json(
      { data: account, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Account GET failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function PATCH(request: Request, context: { params: Promise<{ accountId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { accountId } = await context.params;
    const id = accountIdSchema.safeParse(accountId);
    if (!id.success) throw new ValidationError("Invalid accountId parameter.");

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateAccountSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((i) => ({ field: i.path.join("."), issue: i.message })),
      );
    }

    const updated = await buildService().updateAccount(actor, id.data, parsed.data, requestId);
    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Account PATCH failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
