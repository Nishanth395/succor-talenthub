import { NextResponse } from "next/server";
import { z } from "zod";
import { createFirebaseTokenVerifier } from "@/lib/auth/firebase-admin";
import { authenticateRequest } from "@/lib/auth/session";
import {
  createDrizzleAuditLogWriter,
  createDrizzleUserRepository,
} from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope, ValidationError } from "@/lib/errors";
import {
  createDrizzleUsersRepository,
  createUsersService,
  updateUserSchema,
} from "@/modules/users";

export const dynamic = "force-dynamic";

const userIdSchema = z.string().uuid();

export async function PATCH(request: Request, context: { params: Promise<{ userId: string }> }) {
  const requestId = getOrCreateRequestId(request.headers);

  try {
    const env = getServerEnv();
    const actor = await authenticateRequest({
      headers: request.headers,
      cookieName: env.FIREBASE_SESSION_COOKIE_NAME,
      tokenVerifier: createFirebaseTokenVerifier({ env }),
      userRepository: createDrizzleUserRepository(),
    });

    const { userId } = await context.params;
    const validId = userIdSchema.safeParse(userId);
    if (!validId.success) {
      throw new ValidationError("Invalid userId parameter.");
    }

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = updateUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          issue: issue.message,
        })),
      );
    }

    const service = createUsersService({
      repository: createDrizzleUsersRepository(),
      auditWriter: createDrizzleAuditLogWriter(),
    });
    const updated = await service.updateUser(actor, validId.data, parsed.data, requestId);

    return NextResponse.json(
      { data: updated, meta: { requestId } },
      { status: 200, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
