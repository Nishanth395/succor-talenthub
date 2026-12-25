import { NextResponse } from "next/server";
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
  createUserSchema,
  createUsersService,
} from "@/modules/users";

export const dynamic = "force-dynamic";

function buildService() {
  return createUsersService({
    repository: createDrizzleUsersRepository(),
    auditWriter: createDrizzleAuditLogWriter(),
  });
}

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

    const users = await buildService().listUsers(actor);
    return NextResponse.json(
      { data: users, meta: { requestId } },
      { headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}

export async function POST(request: Request) {
  const requestId = getOrCreateRequestId(request.headers);

  try {
    const env = getServerEnv();
    const actor = await authenticateRequest({
      headers: request.headers,
      cookieName: env.FIREBASE_SESSION_COOKIE_NAME,
      tokenVerifier: createFirebaseTokenVerifier({ env }),
      userRepository: createDrizzleUserRepository(),
    });

    const rawBody: unknown = await request.json().catch(() => null);
    const parsed = createUserSchema.safeParse(rawBody);
    if (!parsed.success) {
      throw new ValidationError(
        "One or more fields failed validation.",
        parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          issue: issue.message,
        })),
      );
    }

    const created = await buildService().provisionUser(actor, parsed.data, requestId);
    return NextResponse.json(
      { data: created, meta: { requestId } },
      { status: 201, headers: { "X-Request-Id": requestId } },
    );
  } catch (err) {
    const { status, body } = toErrorEnvelope(err, requestId);
    return NextResponse.json(body, { status, headers: { "X-Request-Id": requestId } });
  }
}
