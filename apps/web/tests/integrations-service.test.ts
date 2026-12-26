import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuditEventInput, AuthenticatedActor } from "@/lib/auth/types";
import { parseServerEnv } from "@/lib/env";
import {
  createFailClosedTokenCipher,
  signOAuthState,
  verifyOAuthState,
} from "@/modules/integrations/crypto";
import type {
  IntegrationsRepository,
  OAuthConnectionSummary,
} from "@/modules/integrations/repository";
import { createIntegrationsService } from "@/modules/integrations/service";

function makeActor(userId = "u-1"): AuthenticatedActor {
  return {
    userId,
    identityUid: `fb-${userId}`,
    email: `${userId}@succortech.example`,
    fullName: "Test User",
    roles: ["RECRUITER"],
    managedAccountIds: [],
  };
}

function makeConnection(ownerId = "u-1"): OAuthConnectionSummary {
  return {
    id: "conn-1",
    userId: ownerId,
    provider: "GOOGLE_WORKSPACE",
    providerEmail: "owner@succortech.example",
    scopes: ["openid", "email", "https://www.googleapis.com/auth/gmail.readonly"],
    syncStatus: "ACTIVE",
    lastSyncedAt: null,
    createdAt: new Date(),
  };
}

function makeMocks(conn: OAuthConnectionSummary = makeConnection("u-1")) {
  const audits: AuditEventInput[] = [];
  const auditWriter: AuditLogWriter = {
    write: vi.fn(async (ev) => {
      audits.push(ev);
    }),
  };
  const repository: IntegrationsRepository = {
    listByUser: vi.fn(async () => [conn]),
    findById: vi.fn(async () => conn),
    updateSyncStatus: vi.fn(async (_id, syncStatus) => ({ ...conn, syncStatus })),
    listRecentMessagesForUser: vi.fn(async () => []),
  };
  return { repository, auditWriter, audits };
}

describe("integrations security, CSRF state & KMS fail-closed", () => {
  it("signs and verifies OAuth state, rejecting tampered or expired state", () => {
    const secret = "a".repeat(40);
    const state = signOAuthState({
      userId: "u-1",
      provider: "GOOGLE_WORKSPACE",
      secret,
      nowMs: 1_000_000,
    });
    const verified = verifyOAuthState({ state, secret, nowMs: 1_005_000 });
    expect(verified).toEqual({ userId: "u-1", provider: "GOOGLE_WORKSPACE" });

    expect(() => verifyOAuthState({ state: `${state}x`, secret, nowMs: 1_005_000 })).toThrow(
      /signature/i,
    );
    expect(() => verifyOAuthState({ state, secret, nowMs: 1_000_000 + 20 * 60 * 1000 })).toThrow(
      /expired/i,
    );
  });

  it("fails closed when OAuth or KMS configuration is missing", async () => {
    const cipher = createFailClosedTokenCipher();
    await expect(cipher.encrypt("plaintext-token")).rejects.toMatchObject({
      statusCode: 503,
      code: "KMS_NOT_CONFIGURED",
    });

    const { repository, auditWriter } = makeMocks();
    const service = createIntegrationsService({
      repository,
      auditWriter,
      env: parseServerEnv({}),
    });
    await expect(
      service.initiateConnect(makeActor("u-1"), "GOOGLE_WORKSPACE", "r1"),
    ).rejects.toMatchObject({ statusCode: 503, code: "INTEGRATION_NOT_CONFIGURED" });
  });

  it("generates consent URL when configured and blocks cross-user connection management", async () => {
    const { repository, auditWriter, audits } = makeMocks(makeConnection("u-owner"));
    const service = createIntegrationsService({
      repository,
      auditWriter,
      env: parseServerEnv({
        GOOGLE_OAUTH_CLIENT_ID: "client-id",
        GOOGLE_OAUTH_REDIRECT_URI: "https://app.example.com/api/v1/integrations/google/callback",
        OAUTH_STATE_SECRET: "s".repeat(40),
        KMS_TOKEN_KEY_NAME: "projects/p/locations/asia-south1/keyRings/r/cryptoKeys/k",
      }),
    });

    const res = await service.initiateConnect(makeActor("u-owner"), "GOOGLE_WORKSPACE", "r_ok");
    expect(res.consentUrl).toContain("https://accounts.google.com/o/oauth2/v2/auth");
    expect(audits[0]).toMatchObject({ action: "OAUTH_CONNECT_INITIATED" });

    await expect(
      service.disconnect(makeActor("u-other"), "conn-1", "r_deny"),
    ).rejects.toMatchObject({ statusCode: 403 });
  });
});
