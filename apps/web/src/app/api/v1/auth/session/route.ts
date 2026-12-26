import { NextResponse } from "next/server";
import { buildClearSessionCookieHeader, buildSessionCookieHeader } from "@/lib/auth/cookie";
import { createFirebaseTokenVerifier } from "@/lib/auth/firebase-admin";
import { getEffectivePermissions } from "@/lib/auth/permissions";
import { authenticateRequest, extractTokenFromHeaders } from "@/lib/auth/session";
import {
  createDrizzleAuditLogWriter,
  createDrizzleUserRepository,
} from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";
import { getOrCreateRequestId, toErrorEnvelope } from "@/lib/errors";
import { logger } from "@/lib/logger";

export const dynamic = "force-dynamic";

/**
 * Exchanges a verified Firebase ID token (Authorization: Bearer ...) for an
 * HttpOnly server session cookie after resolving the internal PostgreSQL user.
 *
 * Strictly ignores any browser-supplied role/permission fields.
 */
export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);

  try {
    const env = getServerEnv();
    const tokenVerifier = createFirebaseTokenVerifier({ env });
    const userRepository = createDrizzleUserRepository();
    const auditWriter = createDrizzleAuditLogWriter();

    const actor = await authenticateRequest({
      headers: request.headers,
      cookieName: env.FIREBASE_SESSION_COOKIE_NAME,
      tokenVerifier,
      userRepository,
    });

    const rawToken = extractTokenFromHeaders(request.headers, env.FIREBASE_SESSION_COOKIE_NAME);
    if (!rawToken) {
      throw new Error("Expected verified token to be present.");
    }

    await userRepository.recordSuccessfulLogin(actor.userId);
    await auditWriter.write({
      actorId: actor.userId,
      actorRole: actor.roles[0] ?? null,
      action: "AUTH_LOGIN",
      entityType: "user",
      entityId: actor.userId,
      requestId,
      ipAddress: request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ?? null,
      userAgent: request.headers.get("user-agent")?.slice(0, 255) ?? null,
      changes: { roles: actor.roles },
    });

    const secureCookie = env.APP_ENV !== "local" && env.APP_ENV !== "development";
    const setCookie = buildSessionCookieHeader({
      name: env.FIREBASE_SESSION_COOKIE_NAME,
      value: rawToken,
      maxAgeSeconds: env.FIREBASE_SESSION_MAX_AGE_SECONDS,
      secure: secureCookie,
    });

    logger.info("Authenticated session established", {
      requestId,
      actorId: actor.userId,
    });

    return NextResponse.json(
      {
        data: {
          userId: actor.userId,
          email: actor.email,
          fullName: actor.fullName,
          roles: actor.roles,
          permissions: Array.from(getEffectivePermissions(actor.roles)),
        },
        meta: { requestId },
      },
      {
        status: 200,
        headers: {
          "Set-Cookie": setCookie,
          "X-Request-Id": requestId,
        },
      },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    logger.warn("Session creation rejected", {
      requestId,
      errorCode: body.error.code,
      status,
    });
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId },
    });
  }
}

/**
 * Clears the server session cookie cleanly.
 */
export async function DELETE(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);

  try {
    const env = getServerEnv();
    const secureCookie = env.APP_ENV !== "local" && env.APP_ENV !== "development";
    const clearCookie = buildClearSessionCookieHeader(
      env.FIREBASE_SESSION_COOKIE_NAME,
      secureCookie,
    );

    return NextResponse.json(
      { data: { signedOut: true }, meta: { requestId } },
      {
        status: 200,
        headers: {
          "Set-Cookie": clearCookie,
          "X-Request-Id": requestId,
        },
      },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, {
      status,
      headers: { "X-Request-Id": requestId },
    });
  }
}
