"use client";

import * as React from "react";
import Link from "next/link";
import { Building2, Plus, Search, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { AccountBillingWidget } from "@/components/finance/account-billing-widget";
import { AccountIntakeWidget } from "@/components/job-alerts/account-intake-widget";
import { TimesheetSummaryWidget } from "@/components/timesheets/timesheet-summary-widget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface AccountRow {
  id: string;
  accountCode: string;
  name: string;
  industry: string | null;
  website: string | null;
  status: "PROSPECT" | "ACTIVE" | "ON_HOLD" | "INACTIVE";
  primaryOwnerName: string | null;
  updatedAt: string;
}

export default function AccountsPage() {
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = React.useState<AccountRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [searchText, setSearchText] = React.useState("");
  const [showCreate, setShowCreate] = React.useState(false);

  const [name, setName] = React.useState("");
  const [industry, setIndustry] = React.useState("");
  const [website, setWebsite] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const canView = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("ACCOUNT_TEAM") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canCreate = Boolean(user?.permissions.includes("accounts:manage_team"));

  const loadAccounts = React.useCallback(async (q = "") => {
    setLoading(true);
    setError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      const res = await fetch(`/api/v1/accounts${qs}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load client accounts.");
        setItems([]);
        return;
      }
      const payload = (await res.json()) as { data?: AccountRow[] };
      setItems(payload.data ?? []);
    } catch {
      setError("Network error while loading accounts.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canView) {
      void loadAccounts();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canView, loadAccounts]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await fetch("/api/v1/accounts", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: name.trim(),
          ...(industry.trim() ? { industry: industry.trim() } : {}),
          ...(website.trim() ? { website: website.trim() } : {}),
          status: "ACTIVE",
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to create account.");
        return;
      }
      setName("");
      setIndustry("");
      setWebsite("");
      setShowCreate(false);
      await loadAccounts(searchText);
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Client Accounts"
          description="Client organizations, contacts, team memberships, and scoped commercial terms."
          actions={
            canCreate ? (
              <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {showCreate ? "Cancel" : "New Account"}
              </Button>
            ) : null
          }
        />

        {!authLoading && !canView ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Your role does not have access to client accounts.</span>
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

            {showCreate ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Create Client Account</CardTitle>
                  <CardDescription>
                    Commercial terms stay disabled by default until explicitly granted per member.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCreate} className="grid gap-4 sm:grid-cols-3">
                    <Input
                      required
                      placeholder="Account name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                    />
                    <Input
                      placeholder="Industry (optional)"
                      value={industry}
                      onChange={(e) => setIndustry(e.target.value)}
                    />
                    <Input
                      type="url"
                      placeholder="https://client.example"
                      value={website}
                      onChange={(e) => setWebsite(e.target.value)}
                    />
                    <div className="sm:col-span-3">
                      <Button type="submit" size="sm" disabled={creating}>
                        {creating ? "Saving..." : "Save Account"}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            ) : null}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadAccounts(searchText);
              }}
              className="flex gap-2"
            >
              <div className="relative max-w-md flex-1">
                <Search
                  className="text-muted-foreground absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  className="pl-9"
                  placeholder="Search client accounts..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>

            {loading ? (
              <Card>
                <CardContent className="text-muted-foreground p-8 text-center text-sm">
                  Loading accounts...
                </CardContent>
              </Card>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Building2 className="h-6 w-6" aria-hidden="true" />}
                title="No client accounts found"
                description="Accounts assigned to your scope will appear here."
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {items.map((acc) => (
                  <Link key={acc.id} href={`/accounts/${acc.id}`} className="block">
                    <Card className="hover:border-primary/40 h-full transition-colors">
                      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                        <div className="min-w-0">
                          <CardTitle className="truncate text-base">{acc.name}</CardTitle>
                          <CardDescription className="font-mono text-xs">
                            {acc.accountCode}
                            {acc.industry ? ` · ${acc.industry}` : ""}
                          </CardDescription>
                        </div>
                        <StatusBadge
                          status={
                            acc.status === "ACTIVE"
                              ? "ACTIVE"
                              : acc.status === "ON_HOLD"
                                ? "PENDING"
                                : "DRAFT"
                          }
                          label={acc.status}
                        />
                      </CardHeader>
                      <CardContent className="text-muted-foreground text-xs">
                        Owner: {acc.primaryOwnerName ?? "—"}
                      </CardContent>
                    </Card>
                  </Link>
                ))}
              </div>
            )}
            <TimesheetSummaryWidget
              title="Managed-Account Timesheets"
              description="Approved hours, missing submissions, and weekly compliance for your managed accounts."
            />
            <AccountBillingWidget />
            <AccountIntakeWidget />
          </>
        )}
      </div>
    </AppShell>
  );
}
