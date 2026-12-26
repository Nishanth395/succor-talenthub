import "server-only";

import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { auditLogs, users } from "@/lib/db/schema";
import type { ListAuditLogsQuery } from "@/modules/audit/schemas";

export interface AuditLogEntry {
  id: string;
  occurredAt: Date;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string;
  changes: Record<string, unknown> | null;
}

export interface AuditRepository {
  list(
    query: ListAuditLogsQuery,
    allowedEntityTypes?: readonly string[],
  ): Promise<{ items: AuditLogEntry[]; nextCursor: string | null }>;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function encodeCursor(occurredAt: Date, id: string): string {
  return Buffer.from(JSON.stringify({ occurredAt: occurredAt.toISOString(), id })).toString(
    "base64url",
  );
}

function decodeCursor(cursor?: string): { occurredAt: Date; id: string } | null {
  if (!cursor) return null;
  try {
    const parsed = JSON.parse(Buffer.from(cursor, "base64url").toString("utf8")) as {
      occurredAt?: string;
      id?: string;
    };
    if (!parsed.occurredAt || !parsed.id || !UUID_RE.test(parsed.id)) return null;
    const date = new Date(parsed.occurredAt);
    if (Number.isNaN(date.getTime())) return null;
    return { occurredAt: date, id: parsed.id };
  } catch {
    return null;
  }
}

export function createDrizzleAuditRepository(): AuditRepository {
  return {
    async list(query, allowedEntityTypes) {
      if (allowedEntityTypes && allowedEntityTypes.length === 0) {
        return { items: [], nextCursor: null };
      }
      const db = getDb();
      const conditions = [];

      if (allowedEntityTypes) {
        conditions.push(inArray(auditLogs.entityType, [...allowedEntityTypes]));
      }
      if (query.entityType) {
        conditions.push(eq(auditLogs.entityType, query.entityType));
      }
      if (query.action) {
        conditions.push(eq(auditLogs.action, query.action));
      }
      const cursor = decodeCursor(query.cursor);
      if (cursor) {
        conditions.push(
          sql`(${auditLogs.occurredAt}, ${auditLogs.id}) < (${cursor.occurredAt.toISOString()}::timestamptz, ${cursor.id}::uuid)`,
        );
      }

      const rows = await db
        .select({
          id: auditLogs.id,
          occurredAt: auditLogs.occurredAt,
          actorId: auditLogs.actorId,
          actorName: users.fullName,
          actorRole: auditLogs.actorRole,
          action: auditLogs.action,
          entityType: auditLogs.entityType,
          entityId: auditLogs.entityId,
          requestId: auditLogs.requestId,
          changes: auditLogs.changes,
        })
        .from(auditLogs)
        .leftJoin(users, eq(auditLogs.actorId, users.id))
        .where(conditions.length > 0 ? and(...conditions) : undefined)
        .orderBy(desc(auditLogs.occurredAt), desc(auditLogs.id))
        .limit(query.limit + 1);

      const hasMore = rows.length > query.limit;
      const pageRows = hasMore ? rows.slice(0, query.limit) : rows;
      const last = pageRows[pageRows.length - 1];
      return {
        items: pageRows,
        nextCursor: hasMore && last ? encodeCursor(last.occurredAt, last.id) : null,
      };
    },
  };
}
