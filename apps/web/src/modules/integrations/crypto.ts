import "server-only";

import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { AppError } from "@/lib/errors";
import type { IntegrationProvider } from "@/modules/integrations/schemas";

export interface TokenCipher {
  encrypt(plaintext: string): Promise<{ ciphertext: Buffer; keyVersion: string }>;
  decrypt(ciphertext: Buffer, keyVersion: string): Promise<string>;
}

/**
 * Default fail-closed token cipher placeholder until Cloud KMS wiring is enabled
 * for the target GCP project. Guarantees plaintext OAuth tokens are never stored.
 */
export function createFailClosedTokenCipher(kmsKeyName?: string): TokenCipher {
  return {
    async encrypt() {
      throw new AppError(
        "KMS_NOT_CONFIGURED",
        kmsKeyName
          ? "Cloud KMS token encryption client is pending production wiring."
          : "KMS_TOKEN_KEY_NAME must be configured before storing OAuth tokens.",
        503,
      );
    },
    async decrypt() {
      throw new AppError(
        "KMS_NOT_CONFIGURED",
        "Cloud KMS token decryption is not configured.",
        503,
      );
    },
  };
}

/**
 * Signs a CSRF-protected OAuth `state` parameter bound to `userId` and `provider`.
 */
export function signOAuthState(params: {
  userId: string;
  provider: IntegrationProvider;
  secret: string;
  nowMs?: number;
}): string {
  const payload = Buffer.from(
    JSON.stringify({
      uid: params.userId,
      p: params.provider,
      n: randomBytes(16).toString("hex"),
      ts: params.nowMs ?? Date.now(),
    }),
  ).toString("base64url");
  const sig = createHmac("sha256", params.secret).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}

/**
 * Verifies signature, freshness (default 10 min TTL), and payload integrity of OAuth `state`.
 */
export function verifyOAuthState(params: {
  state: string;
  secret: string;
  maxAgeMs?: number;
  nowMs?: number;
}): { userId: string; provider: IntegrationProvider } {
  const parts = params.state.split(".");
  if (parts.length !== 2 || !parts[0] || !parts[1]) {
    throw new AppError("INVALID_OAUTH_STATE", "Invalid OAuth state parameter.", 400);
  }
  const [payload, sig] = parts;
  const expected = createHmac("sha256", params.secret).update(payload).digest("base64url");
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) {
    throw new AppError("INVALID_OAUTH_STATE", "OAuth state signature mismatch.", 400);
  }
  const decoded = JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as {
    uid?: string;
    p?: IntegrationProvider;
    ts?: number;
  };
  const now = params.nowMs ?? Date.now();
  const maxAge = params.maxAgeMs ?? 10 * 60 * 1000;
  if (!decoded.uid || !decoded.p || !decoded.ts || now - decoded.ts > maxAge) {
    throw new AppError("INVALID_OAUTH_STATE", "OAuth state expired.", 400);
  }
  return { userId: decoded.uid, provider: decoded.p };
}
