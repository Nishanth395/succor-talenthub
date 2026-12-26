import { NextResponse } from "next/server";
import { createFirebaseTokenVerifier } from "@/lib/auth/firebase-admin";
import { getEffectivePermissions } from "@/lib/auth/permissions";
import { authenticateRequest } from "@/lib/auth/session";
import { createDrizzleUserRepository } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logServerError } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Returns the authenticated internal user resolved strictly from PostgreSQL.
 */
export async function GET(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);

  try {
    const env = getServerEnv();
    const actor = await authenticateRequest({
      headers: request.headers,
      cookieName: env.FIREBASE_SESSION_COOKIE_NAME,
      tokenVerifier: createFirebaseTokenVerifier({ env }),
      userRepository: createDrizzleUserRepository(),
    });

    return NextResponse.json(
      {
        data: {
          userId: actor.userId,
          email: actor.email,
          fullName: actor.fullName,
          roles: actor.roles,
          permissions: Array.from(getEffectivePermissions(actor.roles)),
          managedAccountIds: actor.managedAccountIds,
        },
        meta: { requestId },
      },
      {
        status: 200,
        headers: { "X-Request-Id": requestId },
      },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    if (status >= 500) {
      logServerError("Auth /me failed", requestId, err);
    }
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId },
    });
  }
}
