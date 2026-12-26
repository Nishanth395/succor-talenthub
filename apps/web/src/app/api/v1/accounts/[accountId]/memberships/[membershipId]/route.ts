import { NextResponse } from "next/server";
import { z } from "zod";
import { requireAuthenticatedActor } from "@/lib/auth/require-actor";
import { createDrizzleAuditLogWriter } from "@/lib/auth/user-repository";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import { logServerError } from "@/lib/logger";
import { createAccountsService, createDrizzleAccountsRepository } from "@/modules/accounts";

export const dynamic = "force-dynamic";

const idSchema = z.string().uuid();

export async function DELETE(
  request: Request,
  context: { params: Promise<{ accountId: string; membershipId: string }> },
) {
  const requestId = getOrCreateRequestId(request.headers);
  try {
    const actor = await requireAuthenticatedActor(request);
    const { accountId, membershipId } = await context.params;
    const accId = idSchema.safeParse(accountId);
    const memId = idSchema.safeParse(membershipId);
    if (!accId.success || !memId.success) {
      throw new ValidationError("Invalid accountId or membershipId parameter.");
    }

    const service = createAccountsService({
      repository: createDrizzleAccountsRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    await service.endMembership(actor, accId.data, memId.data, requestId);
    return new NextResponse(null, { status: 204, headers: { "X-Request-Id": requestId } });
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) logServerError("Account membership DELETE failed", requestId, err);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
