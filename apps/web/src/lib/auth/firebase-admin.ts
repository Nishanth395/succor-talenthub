import "server-only";

import { getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import type { VerifiedIdentity } from "@/lib/auth/types";
import { getFirebaseProjectId, getServerEnv, type ServerEnv } from "@/lib/env";
import { AppError, UnauthorizedError } from "@/lib/errors";

/**
 * Minimal contract matching the official `firebase-admin/auth` Auth interface.
 */
export interface FirebaseAdminDecodedToken {
  uid: string;
  email?: string;
  email_verified?: boolean;
  iss?: string;
  aud?: string | string[];
  iat?: number;
  exp?: number;
  // Note: custom claims like `role` or `permissions` are intentionally IGNORED.
}

export interface FirebaseAdminAuthClient {
  verifyIdToken(idToken: string, checkRevoked?: boolean): Promise<FirebaseAdminDecodedToken>;
}

export interface TokenVerifier {
  verifyIdToken(idToken: string): Promise<VerifiedIdentity>;
}

let cachedAdminAuth: FirebaseAdminAuthClient | null = null;

function getOfficialFirebaseAdminAuth(projectId: string): FirebaseAdminAuthClient {
  if (cachedAdminAuth) {
    return cachedAdminAuth;
  }

  // Prevent duplicate Firebase Admin initialization across Next.js hot reloads / requests.
  const app = getApps().length > 0 ? getApp() : initializeApp({ projectId });
  cachedAdminAuth = getAuth(app);
  return cachedAdminAuth;
}

export function resetFirebaseAdminCache(): void {
  cachedAdminAuth = null;
}

/**
 * Validates decoded Firebase ID token claims as defense-in-depth on top of the
 * official `firebase-admin` SDK signature, revocation, and expiry verification.
 */
export function validateDecodedFirebaseClaims(
  decoded: FirebaseAdminDecodedToken,
  expectedProjectId: string,
  nowSeconds = Math.floor(Date.now() / 1000),
): VerifiedIdentity {
  const uid = typeof decoded.uid === "string" ? decoded.uid.trim() : "";
  if (!uid) {
    throw new UnauthorizedError("Token is missing a valid user identity.");
  }

  const expectedIssuer = `https://securetoken.google.com/${expectedProjectId}`;
  if (decoded.iss !== expectedIssuer) {
    throw new UnauthorizedError("Untrusted token issuer.");
  }

  if (decoded.aud !== expectedProjectId) {
    throw new UnauthorizedError("Token audience does not match this Firebase project.");
  }

  if (typeof decoded.exp !== "number" || decoded.exp <= nowSeconds) {
    throw new UnauthorizedError("Session token has expired.");
  }

  const email = typeof decoded.email === "string" ? decoded.email.trim().toLowerCase() : "";
  if (!email) {
    throw new UnauthorizedError("Token is missing a verified email address.");
  }

  return {
    uid,
    email,
    emailVerified: decoded.email_verified === true,
    issuer: decoded.iss,
    audience: decoded.aud,
    issuedAt: typeof decoded.iat === "number" ? decoded.iat : nowSeconds,
    expiresAt: decoded.exp,
  };
}

/**
 * Creates a fail-closed Firebase ID-token verifier backed by the official Firebase Admin SDK.
 * Never logs raw ID tokens or Admin credentials.
 */
export function createFirebaseTokenVerifier(options?: {
  env?: ServerEnv;
  authClient?: FirebaseAdminAuthClient;
  nowSeconds?: () => number;
}): TokenVerifier {
  const env = options?.env ?? getServerEnv();
  const projectId = getFirebaseProjectId(env);

  if (!projectId) {
    throw new AppError(
      "FIREBASE_CONFIG_MISSING",
      "Firebase authentication is not configured on the server.",
      500,
    );
  }

  return {
    async verifyIdToken(rawToken: string): Promise<VerifiedIdentity> {
      const token = rawToken.trim();
      if (!token) {
        throw new UnauthorizedError("Authentication token is missing.");
      }

      const authClient = options?.authClient ?? getOfficialFirebaseAdminAuth(projectId);
      let decoded: FirebaseAdminDecodedToken;
      try {
        // checkRevoked = true ensures revoked/disabled Firebase sessions fail immediately.
        decoded = await authClient.verifyIdToken(token, true);
      } catch (err) {
        const errorCode =
          typeof err === "object" && err !== null && "code" in err
            ? String((err as { code?: unknown }).code)
            : "";
        const errorMsg = err instanceof Error ? err.message : "";
        if (errorCode === "auth/id-token-expired") {
          throw new UnauthorizedError("Session token has expired.");
        }
        if (errorCode === "auth/id-token-revoked" || errorCode === "auth/user-disabled") {
          throw new UnauthorizedError("Session has been revoked.");
        }
        if (
          errorCode === "app/invalid-credential" ||
          /default credentials|unable to detect a project id|credential/i.test(errorMsg)
        ) {
          throw new AppError(
            "FIREBASE_ADMIN_CREDENTIALS_MISSING",
            "Server credentials are missing. Run `gcloud auth application-default login` locally (or attach a service account on Cloud Run).",
            500,
          );
        }
        throw new UnauthorizedError("Invalid authentication token.");
      }

      return validateDecodedFirebaseClaims(
        decoded,
        projectId,
        options?.nowSeconds ? options.nowSeconds() : undefined,
      );
    },
  };
}
