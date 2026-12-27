"use client";

import * as React from "react";
import Link from "next/link";
import { ShieldAlert, Store } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface VendorRow {
  id: string;
  vendorCode: string;
  legalName: string;
  vendorType: string;
  status: string;
  defaultPaymentTermsType: string;
  defaultPaymentTermsDays: number;
  defaultCurrency: string;
  taxIdMasked: string | null;
  primaryContactEmail: string | null;
}

export default function VendorsPage() {
  const { user, loading: authLoading } = useAuth();
  const [rows, setRows] = React.useState<VendorRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [legalName, setLegalName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [taxId, setTaxId] = React.useState("");
  const [terms, setTerms] = React.useState("NET_30");

  const allowed = Boolean(
    user && (user.roles.includes("HR") || user.roles.includes("SUPER_ADMIN")),
  );

  const load = React.useCallback(async () => {
    if (!allowed) {
      setLoading(false);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/vendors", { credentials: "same-origin", cache: "no-store" });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load vendors.");
        return;
      }
      const body = (await res.json()) as { data?: VendorRow[] };
      setRows(body.data ?? []);
    } finally {
      setLoading(false);
    }
  }, [allowed]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/vendors", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        legalName: legalName.trim(),
        ...(email.trim() ? { primaryContactEmail: email.trim() } : {}),
        ...(taxId.trim() ? { taxId: taxId.trim() } : {}),
        defaultPaymentTermsType: terms,
      }),
    });
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Failed to create vendor.");
      return;
    }
    setLegalName("");
    setEmail("");
    setTaxId("");
    setMessage("Vendor added.");
    await load();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Directory"
          description="Manage staffing & consulting vendors, masked tax identifiers, and default payment terms."
        />
        {!authLoading && !allowed ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5" aria-hidden="true" />
              Your role does not have access to vendor or financial records.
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
            {message ? (
              <div className="border-primary/30 bg-primary/10 rounded-md border px-4 py-3 text-sm">
                {message}
              </div>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Store className="h-4 w-4" aria-hidden="true" />
                  Add Vendor
                </CardTitle>
                <CardDescription>
                  Duplicate business names and tax IDs are rejected automatically.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-5">
                  <Input
                    required
                    placeholder="Legal business name"
                    value={legalName}
                    onChange={(e) => setLegalName(e.target.value)}
                  />
                  <Input
                    type="email"
                    placeholder="Primary contact email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                  />
                  <Input
                    placeholder="Tax ID (masked in UI)"
                    value={taxId}
                    onChange={(e) => setTaxId(e.target.value)}
                  />
                  <select
                    aria-label="Default payment terms"
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                  >
                    <option value="NET_7">Net 7</option>
                    <option value="NET_15">Net 15</option>
                    <option value="NET_30">Net 30</option>
                    <option value="NET_45">Net 45</option>
                    <option value="NET_60">Net 60</option>
                  </select>
                  <Button type="submit" size="sm">
                    Create Vendor
                  </Button>
                </form>
              </CardContent>
            </Card>

            <Card>
              <CardContent className="p-0">
                {loading ? (
                  <p className="text-muted-foreground p-6 text-center text-sm">Loading...</p>
                ) : rows.length === 0 ? (
                  <p className="text-muted-foreground p-6 text-center text-sm">
                    No vendors registered yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground border-b uppercase">
                        <tr>
                          <th className="p-3">Vendor</th>
                          <th className="p-3">Type</th>
                          <th className="p-3">Terms</th>
                          <th className="p-3">Tax ID</th>
                          <th className="p-3">Status</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows.map((v) => (
                          <tr key={v.id}>
                            <td className="p-3">
                              <Link
                                href={`/vendors/${v.id}`}
                                className="font-medium hover:underline"
                              >
                                {v.legalName}
                              </Link>
                              <div className="text-muted-foreground font-mono text-[11px]">
                                {v.vendorCode}
                              </div>
                            </td>
                            <td className="p-3">{v.vendorType}</td>
                            <td className="p-3">
                              {v.defaultPaymentTermsType} ({v.defaultPaymentTermsDays}d)
                            </td>
                            <td className="p-3 font-mono">{v.taxIdMasked ?? "—"}</td>
                            <td className="p-3">
                              <Badge variant="outline">{v.status}</Badge>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        )}
      </div>
    </AppShell>
  );
}
