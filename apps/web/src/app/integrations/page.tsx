"use client";

import * as React from "react";
import { Mail, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface ProviderInfo {
  provider: "GOOGLE_WORKSPACE" | "MICROSOFT_365";
  configured: boolean;
  scopes: string[];
  missingEnv: string[];
}

interface ConnectionRow {
  id: string;
  provider: "GOOGLE_WORKSPACE" | "MICROSOFT_365";
  providerEmail: string;
  syncStatus: string;
  lastSyncedAt: string | null;
}

export default function IntegrationsPage() {
  const { user, loading: authLoading } = useAuth();
  const [providers, setProviders] = React.useState<ProviderInfo[]>([]);
  const [connections, setConnections] = React.useState<ConnectionRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const load = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/integrations", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load integrations.");
        return;
      }
      const payload = (await res.json()) as {
        data: { providers: ProviderInfo[]; connections: ConnectionRow[] };
      };
      setProviders(payload.data.providers);
      setConnections(payload.data.connections);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && user) {
      void load();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, user, load]);

  async function handleConnect(provider: "GOOGLE_WORKSPACE" | "MICROSOFT_365") {
    setError(null);
    const slug = provider === "GOOGLE_WORKSPACE" ? "google" : "microsoft";
    const res = await fetch(`/api/v1/integrations/${slug}/connect`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Unable to initiate OAuth connection.");
      return;
    }
    const payload = (await res.json()) as { data: { consentUrl: string } };
    window.location.assign(payload.data.consentUrl);
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Email Integrations"
          description="Connect your own Google Workspace (Gmail) or Microsoft 365 mailbox using read-only scopes and encrypted token storage."
        />

        {!authLoading && !user ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Please sign in to manage your email integrations.</span>
            </CardContent>
          </Card>
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
              >
                {error}
              </div>
            ) : null}

            <div className="grid gap-4 md:grid-cols-2">
              {providers.map((p) => (
                <Card key={p.provider}>
                  <CardHeader className="flex flex-row items-start justify-between gap-2">
                    <div>
                      <CardTitle className="flex items-center gap-2 text-base">
                        <Mail className="h-4 w-4" aria-hidden="true" />
                        {p.provider === "GOOGLE_WORKSPACE"
                          ? "Google Workspace (Gmail)"
                          : "Microsoft 365 (Graph)"}
                      </CardTitle>
                      <CardDescription className="text-xs">
                        Read-only mail sync · Tokens encrypted via Cloud KMS
                      </CardDescription>
                    </div>
                    <StatusBadge
                      status={p.configured ? "READY" : "PLANNED"}
                      label={p.configured ? "Ready" : "Setup Required"}
                    />
                  </CardHeader>
                  <CardContent className="space-y-3 text-xs">
                    <div className="flex flex-wrap gap-1.5">
                      {p.scopes.map((s) => (
                        <Badge key={s} variant="outline" className="font-mono text-[10px]">
                          {s}
                        </Badge>
                      ))}
                    </div>
                    {!p.configured ? (
                      <p className="text-muted-foreground">
                        Missing env: <span className="font-mono">{p.missingEnv.join(", ")}</span>
                      </p>
                    ) : null}
                    <Button size="sm" onClick={() => void handleConnect(p.provider)}>
                      {p.configured ? "Connect Mailbox" : "Check Configuration"}
                    </Button>
                  </CardContent>
                </Card>
              ))}
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">My Connected Mailboxes</CardTitle>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="text-muted-foreground text-sm">Loading connections...</p>
                ) : connections.length === 0 ? (
                  <p className="text-muted-foreground text-sm">
                    No mailboxes connected yet. OAuth tokens are never exposed in the browser.
                  </p>
                ) : (
                  <ul className="divide-y text-sm">
                    {connections.map((c) => (
                      <li key={c.id} className="flex items-center justify-between py-2">
                        <div>
                          <p className="font-medium">{c.providerEmail}</p>
                          <p className="text-muted-foreground text-xs">{c.provider}</p>
                        </div>
                        <StatusBadge
                          status={c.syncStatus === "ACTIVE" ? "ACTIVE" : "PENDING"}
                          label={c.syncStatus}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
