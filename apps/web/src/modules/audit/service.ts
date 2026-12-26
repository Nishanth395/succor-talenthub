import "server-only";

import { authorize } from "@/lib/auth/authorize";
import type { AuthenticatedActor } from "@/lib/auth/types";
import { ForbiddenError } from "@/lib/errors";
import type { AuditLogEntry, AuditRepository } from "@/modules/audit/repository";
import {
  HR_AUDIT_ENTITY_TYPES,
  TEAM_AUDIT_ENTITY_TYPES,
  type ListAuditLogsQuery,
} from "@/modules/audit/schemas";

export function createAuditService(repository: AuditRepository) {
  return {
    async listLogs(
      actor: AuthenticatedActor,
      query: ListAuditLogsQuery,
    ): Promise<{
      scope: "ALL" | "TEAM" | "HR";
      items: AuditLogEntry[];
      nextCursor: string | null;
    }> {
      if (authorize(actor, "audit:read_all")) {
        const res = await repository.list(query);
        return { scope: "ALL", ...res };
      }
      if (authorize(actor, "audit:read_team")) {
        const res = await repository.list(query, TEAM_AUDIT_ENTITY_TYPES);
        return { scope: "TEAM", ...res };
      }
      if (authorize(actor, "audit:read_hr")) {
        const res = await repository.list(query, HR_AUDIT_ENTITY_TYPES);
        return { scope: "HR", ...res };
      }
      throw new ForbiddenError("You do not have permission to view audit logs.");
    },
  };
}
