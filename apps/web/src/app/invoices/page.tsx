"use client";

import * as React from "react";
import { ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface InvoiceRow {
  id: string;
  vendorName: string | null;
  invoiceNumber: string;
  invoiceDate: string;
  dueDate: string;
  totalAmount: string;
  currency: string;
  approvalStatus: string;
  paymentStatus: string;
  documentFilename: string | null;
}

export default function InvoicesPage() {
  const { user, loading: authLoading } = useAuth();
  const [rows, setRows] = React.useState<InvoiceRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const allowed = Boolean(
    user && (user.roles.includes("HR") || user.roles.includes("SUPER_ADMIN")),
  );

  const load = React.useCallback(async () => {
    if (!allowed) return;
    setError(null);
    const res = await fetch("/api/invoices", { credentials: "same-origin", cache: "no-store" });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Unable to load invoices.");
      return;
    }
    const body = (await res.json()) as { data?: InvoiceRow[] };
    setRows(body.data ?? []);
  }, [allowed]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function decide(id: string, approvalStatus: "APPROVED" | "REJECTED") {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/invoices/${id}`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ approvalStatus }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Approval update failed.");
      return;
    }
    setMessage(`Invoice ${approvalStatus.toLowerCase()}.`);
    await load();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Invoices"
          description="Invoice approval queue with private GCS document references and duplicate-number protection."
        />
        {!authLoading && !allowed ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5" aria-hidden="true" />
              Your role does not have access to vendor invoices.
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
                <CardTitle className="text-base">Invoice Register</CardTitle>
                <CardDescription>
                  Documents are stored in private Cloud Storage and accessed strictly via
                  short-lived signed URLs.
                </CardDescription>
              </CardHeader>
              <CardContent className="p-0">
                {rows.length === 0 ? (
                  <p className="text-muted-foreground p-6 text-center text-sm">
                    No vendor invoices recorded yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground border-b uppercase">
                        <tr>
                          <th className="p-3">Invoice</th>
                          <th className="p-3">Vendor</th>
                          <th className="p-3">Due Date</th>
                          <th className="p-3">Amount</th>
                          <th className="p-3">Approval / Payment</th>
                          <th className="p-3">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {rows.map((inv) => (
                          <tr key={inv.id}>
                            <td className="p-3 font-mono font-medium">{inv.invoiceNumber}</td>
                            <td className="p-3">{inv.vendorName ?? "—"}</td>
                            <td className="p-3 font-mono">{inv.dueDate}</td>
                            <td className="p-3 font-mono">
                              {inv.currency} {inv.totalAmount}
                            </td>
                            <td className="p-3">
                              <Badge variant="outline">{inv.approvalStatus}</Badge>{" "}
                              <Badge variant="secondary">{inv.paymentStatus}</Badge>
                            </td>
                            <td className="p-3">
                              {inv.approvalStatus === "PENDING" ? (
                                <div className="flex gap-1">
                                  <Button
                                    size="sm"
                                    variant="outline"
                                    onClick={() => void decide(inv.id, "APPROVED")}
                                  >
                                    Approve
                                  </Button>
                                  <Button
                                    size="sm"
                                    variant="ghost"
                                    onClick={() => void decide(inv.id, "REJECTED")}
                                  >
                                    Reject
                                  </Button>
                                </div>
                              ) : (
                                <span className="text-muted-foreground">—</span>
                              )}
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
