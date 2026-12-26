import "server-only";

import { assertAuthorized } from "@/lib/auth/authorize";
import type { AuditLogWriter } from "@/lib/auth/session";
import type { AuthenticatedActor } from "@/lib/auth/types";
import type { ServerEnv } from "@/lib/env";
import { AppError, NotFoundError } from "@/lib/errors";
import { signOAuthState } from "@/modules/integrations/crypto";
import {
  buildOAuthConsentUrl,
  getProviderReadiness,
  type ProviderReadiness,
} from "@/modules/integrations/providers";
import type {
  EmailMessageSummary,
  IntegrationsRepository,
  OAuthConnectionSummary,
} from "@/modules/integrations/repository";
import type {
  IntegrationProvider,
  UpdateConnectionStatusInput,
} from "@/modules/integrations/schemas";

export interface IntegrationsServiceDeps {
  repository: IntegrationsRepository;
  auditWriter: AuditLogWriter;
  env?: ServerEnv;
}

/**
 * Self-scoped email integration service (`integrations:manage_self`).
 * Users can manage strictly their own connections; plaintext tokens never leave the server.
 */
export function createIntegrationsService(deps: IntegrationsServiceDeps) {
  return {
    async listOwnConnections(actor: AuthenticatedActor): Promise<{
      providers: ProviderReadiness[];
      connections: OAuthConnectionSummary[];
    }> {
      assertAuthorized(actor, "integrations:manage_self", { ownerUserId: actor.userId });
      const connections = await deps.repository.listByUser(actor.userId);
      return {
        providers: getProviderReadiness(deps.env),
        connections,
      };
    },

    async initiateConnect(
      actor: AuthenticatedActor,
      provider: IntegrationProvider,
      requestId: string,
    ): Promise<{ consentUrl: string; provider: IntegrationProvider }> {
      assertAuthorized(actor, "integrations:manage_self", { ownerUserId: actor.userId });
      const secret = deps.env?.OAUTH_STATE_SECRET;
      if (!secret) {
        throw new AppError(
          "INTEGRATION_NOT_CONFIGURED",
          `${provider} OAuth integration is not configured yet. Set OAUTH_STATE_SECRET and provider credentials.`,
          503,
        );
      }

      const state = signOAuthState({ userId: actor.userId, provider, secret });
      const consentUrl = buildOAuthConsentUrl({ provider, state, env: deps.env });
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "OAUTH_CONNECT_INITIATED",
        entityType: "oauth_connection",
        requestId,
        changes: { provider },
      });
      return { consentUrl, provider };
    },

    async updateStatus(
      actor: AuthenticatedActor,
      connectionId: string,
      input: UpdateConnectionStatusInput,
      requestId: string,
    ): Promise<OAuthConnectionSummary> {
      const existing = await deps.repository.findById(connectionId);
      if (!existing) throw new NotFoundError("OAuth connection not found.");
      assertAuthorized(actor, "integrations:manage_self", { ownerUserId: existing.userId });

      const updated = await deps.repository.updateSyncStatus(connectionId, input.syncStatus);
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "OAUTH_CONNECTION_UPDATED",
        entityType: "oauth_connection",
        entityId: connectionId,
        requestId,
        changes: { provider: existing.provider, syncStatus: input.syncStatus },
      });
      return updated;
    },

    async disconnect(
      actor: AuthenticatedActor,
      connectionId: string,
      requestId: string,
    ): Promise<void> {
      const existing = await deps.repository.findById(connectionId);
      if (!existing) throw new NotFoundError("OAuth connection not found.");
      assertAuthorized(actor, "integrations:manage_self", { ownerUserId: existing.userId });

      await deps.repository.updateSyncStatus(connectionId, "DISCONNECTED");
      await deps.auditWriter.write({
        actorId: actor.userId,
        actorRole: actor.roles[0] ?? null,
        action: "OAUTH_CONNECTION_DISCONNECTED",
        entityType: "oauth_connection",
        entityId: connectionId,
        requestId,
        changes: { provider: existing.provider },
      });
    },

    async listOwnMessages(actor: AuthenticatedActor): Promise<EmailMessageSummary[]> {
      assertAuthorized(actor, "integrations:manage_self", { ownerUserId: actor.userId });
      return deps.repository.listRecentMessagesForUser(actor.userId);
    },
  };
}
