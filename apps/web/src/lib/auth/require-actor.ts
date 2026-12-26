import "server-only";

import { createFirebaseTokenVerifier } from "@/lib/auth/firebase-admin";
import { authenticateRequest } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { createDrizzleUserRepository } from "@/lib/auth/user-repository";
import { getServerEnv } from "@/lib/env";

export async function requireAuthenticatedActor(request: Request): Promise<AuthenticatedActor> {
  const env = getServerEnv();
  return authenticateRequest({
    headers: request.headers,
    cookieName: env.FIREBASE_SESSION_COOKIE_NAME,
    tokenVerifier: createFirebaseTokenVerifier({ env }),
    userRepository: createDrizzleUserRepository(),
  });
}
