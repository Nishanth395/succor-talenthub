import "server-only";

import { and, desc, eq, inArray, ne } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { emailMessages, oauthConnections } from "@/lib/db/schema";
import { NotFoundError } from "@/lib/errors";
import type { IntegrationProvider, SyncStatus } from "@/modules/integrations/schemas";

/** Safe public view — NEVER includes encrypted token blobs or sync cursors. */
export interface OAuthConnectionSummary {
  id: string;
  userId: string;
  provider: IntegrationProvider;
  providerEmail: string;
  scopes: string[];
  syncStatus: SyncStatus;
  lastSyncedAt: Date | null;
  createdAt: Date;
}

export interface EmailMessageSummary {
  id: string;
  oauthConnectionId: string;
  providerMessageId: string;
  direction: string;
  fromAddress: string;
  subject: string | null;
  hasAttachments: boolean;
  ingestedResumeVersionId: string | null;
  receivedAt: Date;
}

export interface IntegrationsRepository {
  listByUser(userId: string): Promise<OAuthConnectionSummary[]>;
  findById(connectionId: string): Promise<OAuthConnectionSummary | null>;
  updateSyncStatus(connectionId: string, syncStatus: SyncStatus): Promise<OAuthConnectionSummary>;
  listRecentMessagesForUser(userId: string): Promise<EmailMessageSummary[]>;
}

const CONNECTION_SAFE_SELECT = {
  id: oauthConnections.id,
  userId: oauthConnections.userId,
  provider: oauthConnections.provider,
  providerEmail: oauthConnections.providerEmail,
  scopes: oauthConnections.scopes,
  syncStatus: oauthConnections.syncStatus,
  lastSyncedAt: oauthConnections.lastSyncedAt,
  createdAt: oauthConnections.createdAt,
};

export function createDrizzleIntegrationsRepository(): IntegrationsRepository {
  return {
    async listByUser(userId) {
      const db = getDb();
      const rows = await db
        .select(CONNECTION_SAFE_SELECT)
        .from(oauthConnections)
        .where(
          and(eq(oauthConnections.userId, userId), ne(oauthConnections.syncStatus, "DISCONNECTED")),
        )
        .orderBy(desc(oauthConnections.createdAt));
      return rows.map((r) => ({
        ...r,
        provider: r.provider as IntegrationProvider,
        syncStatus: r.syncStatus as SyncStatus,
      }));
    },

    async findById(connectionId) {
      const db = getDb();
      const [row] = await db
        .select(CONNECTION_SAFE_SELECT)
        .from(oauthConnections)
        .where(eq(oauthConnections.id, connectionId))
        .limit(1);
      if (!row) return null;
      return {
        ...row,
        provider: row.provider as IntegrationProvider,
        syncStatus: row.syncStatus as SyncStatus,
      };
    },

    async updateSyncStatus(connectionId, syncStatus) {
      const db = getDb();
      const [row] = await db
        .update(oauthConnections)
        .set({ syncStatus, updatedAt: new Date() })
        .where(eq(oauthConnections.id, connectionId))
        .returning(CONNECTION_SAFE_SELECT);
      if (!row) throw new NotFoundError("OAuth connection not found.");
      return {
        ...row,
        provider: row.provider as IntegrationProvider,
        syncStatus: row.syncStatus as SyncStatus,
      };
    },

    async listRecentMessagesForUser(userId) {
      const db = getDb();
      const connections = await db
        .select({ id: oauthConnections.id })
        .from(oauthConnections)
        .where(eq(oauthConnections.userId, userId));
      if (connections.length === 0) return [];
      const ids = connections.map((c) => c.id);
      return db
        .select({
          id: emailMessages.id,
          oauthConnectionId: emailMessages.oauthConnectionId,
          providerMessageId: emailMessages.providerMessageId,
          direction: emailMessages.direction,
          fromAddress: emailMessages.fromAddress,
          subject: emailMessages.subject,
          hasAttachments: emailMessages.hasAttachments,
          ingestedResumeVersionId: emailMessages.ingestedResumeVersionId,
          receivedAt: emailMessages.receivedAt,
        })
        .from(emailMessages)
        .where(inArray(emailMessages.oauthConnectionId, ids))
        .orderBy(desc(emailMessages.receivedAt))
        .limit(50);
    },
  };
}
