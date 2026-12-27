import "server-only";

import { OAuth2Client } from "google-auth-library";
import type { ServerEnv } from "@/lib/env";
import { ForbiddenError, UnauthorizedError } from "@/lib/errors";

const TRUSTED_GOOGLE_ISSUERS = new Set(["https://accounts.google.com", "accounts.google.com"]);

export interface VerifiedSchedulerCaller {
  email: string;
  subject: string;
  issuer: string;
}

export interface SchedulerTokenClaims {
  iss?: string;
  aud?: string | string[];
  exp?: number;
  email?: string;
  email_verified?: boolean;
  sub?: string;
}

export interface OidcTokenVerifier {
  verifyIdToken(token: string, expectedAudience: string): Promise<SchedulerTokenClaims>;
}

export function createGoogleOidcTokenVerifier(): OidcTokenVerifier {
  const client = new OAuth2Client();
  return {
    async verifyIdToken(token: string, expectedAudience: string): Promise<SchedulerTokenClaims> {
      const ticket = await client.verifyIdToken({
        idToken: token,
        audience: expectedAudience,
      });
      const payload = ticket.getPayload();
      if (!payload) {
        throw new UnauthorizedError("OIDC identity token payload is empty.");
      }
      return payload;
    },
  };
}

function parseAllowlist(raw: string | undefined): Set<string> {
  if (!raw) return new Set();
  return new Set(
    raw
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  );
}

/**
 * Verifies Google Cloud OIDC Bearer identity tokens for internal Cloud Scheduler / Cloud Tasks
 * endpoints. Strictly rejects ordinary Firebase user session cookies and fails closed when
 * audience or service-account allowlist configuration is missing.
 */
export async function verifySchedulerOidcRequest(params: {
  authorizationHeader: string | null;
  env: Pick<ServerEnv, "SCHEDULER_OIDC_AUDIENCE" | "SCHEDULER_ALLOWED_SERVICE_ACCOUNTS">;
  verifier?: OidcTokenVerifier;
  nowEpochSeconds?: number;
}): Promise<VerifiedSchedulerCaller> {
  const expectedAudience = params.env.SCHEDULER_OIDC_AUDIENCE?.trim();
  const allowlist = parseAllowlist(params.env.SCHEDULER_ALLOWED_SERVICE_ACCOUNTS);

  // Fail closed when verification config is missing or empty.
  if (!expectedAudience || allowlist.size === 0) {
    throw new UnauthorizedError("Internal automation OIDC verification is not configured.");
  }

  const header = params.authorizationHeader?.trim() ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) {
    throw new UnauthorizedError("Missing Bearer OIDC identity token.");
  }
  const token = header.slice(7).trim();
  if (!token) {
    throw new UnauthorizedError("Empty Bearer OIDC identity token.");
  }

  const verifier = params.verifier ?? createGoogleOidcTokenVerifier();
  let claims: SchedulerTokenClaims;
  try {
    claims = await verifier.verifyIdToken(token, expectedAudience);
  } catch {
    throw new UnauthorizedError("Invalid or unverifiable OIDC identity token.");
  }

  if (!claims.iss || !TRUSTED_GOOGLE_ISSUERS.has(claims.iss)) {
    throw new UnauthorizedError("Untrusted OIDC token issuer.");
  }

  const audMatch = Array.isArray(claims.aud)
    ? claims.aud.includes(expectedAudience)
    : claims.aud === expectedAudience;
  if (!audMatch) {
    throw new UnauthorizedError("OIDC token audience mismatch.");
  }

  const now = params.nowEpochSeconds ?? Math.floor(Date.now() / 1000);
  if (!claims.exp || claims.exp <= now) {
    throw new UnauthorizedError("OIDC identity token has expired.");
  }

  if (!claims.email || claims.email_verified !== true || !claims.sub) {
    throw new UnauthorizedError("OIDC token missing verified service-account identity.");
  }

  if (!allowlist.has(claims.email.toLowerCase())) {
    throw new ForbiddenError("Caller service account is not authorized to run automations.");
  }

  return {
    email: claims.email.toLowerCase(),
    subject: claims.sub,
    issuer: claims.iss,
  };
}
