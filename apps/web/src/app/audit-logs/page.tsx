"use client";

import * as React from "react";
import { ClipboardList, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent } from "@/components/ui/card";

interface AuditRow {
  id: string;
  occurredAt: string;
  actorName: string | null;
  actorRole: string | null;
  action: string;
  entityType: string;
  entityId: string | null;
  requestId: string;
}

export default function AuditLogsPage() {
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = React.useState<AuditRow[]>([]);
  const [scope, setScope] = React.useState<string | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const canView = Boolean(
    user &&
    (user.roles.includes("SUPER_ADMIN") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("HR")),
  );

  React.useEffect(() => {
    if (!authLoading && canView) {
      setLoading(true);
      void fetch("/api/v1/audit-logs?limit=50", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then(async (res) => {
          if (!res.ok) {
            const body = (await res.json().catch(() => null)) as {
              error?: { message?: string };
            } | null;
            setError(body?.error?.message ?? "Unable to load audit logs.");
            return;
          }
          const payload = (await res.json()) as {
            data?: AuditRow[];
            meta?: { scope?: string };
          };
          setItems(payload.data ?? []);
          setScope(payload.meta?.scope ?? null);
        })
        .finally(() => setLoading(false));
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canView]);

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Audit Logs"
          description="Immutable append-only activity log scoped strictly to your role."
          actions={scope ? <Badge variant="secondary">Scope: {scope}</Badge> : null}
        />

        {!authLoading && !canView ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Audit logs are restricted to Super Admin, Manager, and HR roles.</span>
            </CardContent>
          </Card>
        ) : error ? (
          <Card>
            <CardContent className="text-destructive p-6 text-sm">{error}</CardContent>
          </Card>
        ) : loading ? (
          <Card>
            <CardContent className="text-muted-foreground p-8 text-center text-sm">
              Loading audit trail...
            </CardContent>
          </Card>
        ) : items.length === 0 ? (
          <EmptyState
            icon={<ClipboardList className="h-6 w-6" aria-hidden="true" />}
            title="No audit events yet"
            description="Events recorded within your role scope will appear here."
          />
        ) : (
          <Card>
            <CardContent className="overflow-x-auto p-4">
              <table className="w-full text-left text-sm">
                <thead className="text-muted-foreground border-b text-xs uppercase">
                  <tr>
                    <th className="py-2 pr-4">Time</th>
                    <th className="py-2 pr-4">Action</th>
                    <th className="py-2 pr-4">Entity</th>
                    <th className="py-2 pr-4">Actor</th>
                    <th className="py-2">Request ID</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {items.map((row) => (
                    <tr key={row.id}>
                      <td className="text-muted-foreground whitespace-nowrap py-2 pr-4 text-xs">
                        {new Date(row.occurredAt).toLocaleString()}
                      </td>
                      <td className="py-2 pr-4 font-mono text-xs font-medium">{row.action}</td>
                      <td className="py-2 pr-4 text-xs">{row.entityType}</td>
                      <td className="py-2 pr-4 text-xs">
                        {row.actorName ?? "System"}
                        {row.actorRole ? ` (${row.actorRole})` : ""}
                      </td>
                      <td className="text-muted-foreground py-2 font-mono text-xs">
                        {row.requestId}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </CardContent>
          </Card>
        )}
      </div>
    </AppShell>
  );
}
