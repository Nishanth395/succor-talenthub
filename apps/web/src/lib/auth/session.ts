import "server-only";

import type { TokenVerifier } from "@/lib/auth/firebase-admin";
import type { AuditEventInput, AuthenticatedActor, InternalUserRecord } from "@/lib/auth/types";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";

export interface UserLookupRepository {
  findByIdentityUid(identityUid: string): Promise<InternalUserRecord | null>;
  recordSuccessfulLogin(userId: string): Promise<void>;
}

export interface AuditLogWriter {
  write(event: AuditEventInput): Promise<void>;
}

/**
 * Extracts a Firebase ID token strictly from the Authorization Bearer header
 * or the configured HttpOnly session cookie. Never reads query parameters or
 * browser-supplied role/permission headers.
 */
export function extractTokenFromHeaders(headers: Headers, cookieName: string): string | null {
  const authHeader = headers.get("authorization");
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearer = authHeader.slice("Bearer ".length).trim();
    return bearer.length > 0 ? bearer : null;
  }

  const cookieHeader = headers.get("cookie");
  if (!cookieHeader) {
    return null;
  }

  for (const part of cookieHeader.split(";")) {
    const separatorIdx = part.indexOf("=");
    if (separatorIdx === -1) continue;
    const key = part.slice(0, separatorIdx).trim();
    if (key === cookieName) {
      const value = decodeURIComponent(part.slice(separatorIdx + 1).trim());
      return value.length > 0 ? value : null;
    }
  }

  return null;
}

/**
 * Resolves a verified Firebase identity to an active, authorized PostgreSQL user.
 *
 * Security invariants:
 * - Never auto-creates users or assigns privileged roles.
 * - Rejects unknown UIDs, disabled users, soft-deleted users, unverified emails, and role-less accounts.
 * - Roles always come from PostgreSQL (`users` + `user_roles`), never from Firebase token claims or request bodies.
 */
export async function authenticateRequest(options: {
  headers: Headers;
  cookieName: string;
  tokenVerifier: TokenVerifier;
  userRepository: UserLookupRepository;
}): Promise<AuthenticatedActor> {
  const rawToken = extractTokenFromHeaders(options.headers, options.cookieName);
  if (!rawToken) {
    throw new UnauthorizedError("Authentication is required.");
  }

  const identity = await options.tokenVerifier.verifyIdToken(rawToken);
  if (!identity.emailVerified) {
    throw new ForbiddenError("Email address must be verified before accessing this platform.");
  }

  const internalUser = await options.userRepository.findByIdentityUid(identity.uid);
  if (!internalUser) {
    throw new ForbiddenError("Account is not provisioned in Succor TalentHub.");
  }

  if (internalUser.deletedAt !== null || !internalUser.isActive) {
    throw new ForbiddenError("Account is disabled.");
  }

  if (internalUser.roles.length === 0) {
    throw new ForbiddenError("Account has no assigned role.");
  }

  return {
    userId: internalUser.id,
    identityUid: internalUser.identityUid,
    email: internalUser.email,
    fullName: internalUser.fullName,
    roles: internalUser.roles,
    managedAccountIds: internalUser.managedAccountIds,
    ...(internalUser.commercialReadAccountIds !== undefined
      ? { commercialReadAccountIds: internalUser.commercialReadAccountIds }
      : {}),
    ...(internalUser.commercialWriteAccountIds !== undefined
      ? { commercialWriteAccountIds: internalUser.commercialWriteAccountIds }
      : {}),
  };
}
