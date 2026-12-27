"use client";

import * as React from "react";
import { Download, RefreshCw, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

interface PaymentRow {
  id: string;
  paymentReference: string;
  vendorName: string | null;
  accountName: string | null;
  currency: string;
  totalAmount: string;
  amountPaid: string;
  termsSnapshotType: string;
  termsSnapshotDays: number;
  dueDate: string;
  status: string;
}

interface ReportData {
  currencyTotals: Array<{
    currency: string;
    totalApprovedObligations: string;
    totalPaid: string;
    totalOutstanding: string;
    totalOverdue: string;
    upcomingDueCount: number;
    overdueCount: number;
  }>;
  ageingCounts: Record<string, number>;
  paymentsAwaitingApproval: number;
  completedPayments: number;
  rows: PaymentRow[];
}

interface EventRow {
  id: string;
  eventType: string;
  recipientType: string | null;
  messageSummary: string;
  createdAt: string;
}

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

export default function PaymentsPage() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = React.useState<"register" | "reminders">("register");
  const [report, setReport] = React.useState<ReportData | null>(null);
  const [events, setEvents] = React.useState<EventRow[]>([]);
  const [statusFilter, setStatusFilter] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  const allowed = Boolean(
    user && (user.roles.includes("HR") || user.roles.includes("SUPER_ADMIN")),
  );

  const load = React.useCallback(async () => {
    if (!allowed) return;
    setError(null);
    const qs = statusFilter ? `?status=${statusFilter}` : "";
    const [repRes, evRes] = await Promise.all([
      fetch(`/api/payments/reports${qs}`, { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/payments/reminders?limit=100", { credentials: "same-origin", cache: "no-store" }),
    ]);
    if (repRes.ok) {
      const body = (await repRes.json()) as { data?: ReportData };
      setReport(body.data ?? null);
    } else {
      setError("Unable to load payment reports.");
    }
    if (evRes.ok) {
      const body = (await evRes.json()) as { data?: EventRow[] };
      setEvents(body.data ?? []);
    }
  }, [allowed, statusFilter]);

  React.useEffect(() => {
    void load();
  }, [load]);

  function exportCsv() {
    if (!report) return;
    const headers = ["Ref", "Vendor", "Account", "Currency", "Total", "Paid", "Due Date", "Status"];
    const lines = [
      headers.map(csvCell).join(","),
      ...report.rows.map((r) =>
        [
          r.paymentReference,
          r.vendorName,
          r.accountName,
          r.currency,
          r.totalAmount,
          r.amountPaid,
          r.dueDate,
          r.status,
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "vendor-payments-report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Vendor Payments & Ageing"
          description="Track payment obligations, decimal-safe balances, due-date snapshots, and DRY_RUN reminder/escalation history."
          actions={
            allowed ? (
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={exportCsv}
                  disabled={!report?.rows.length}
                >
                  <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Export CSV
                </Button>
                <Button size="sm" variant="outline" onClick={() => void load()}>
                  <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                  Refresh
                </Button>
              </div>
            ) : null
          }
        />

        {!authLoading && !allowed ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5" aria-hidden="true" />
              Your role does not have access to vendor payment records.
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

            {report ? (
              <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
                <Card>
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-[11px] uppercase">Approved</p>
                    <p className="mt-1 font-mono text-base font-semibold">
                      {report.currencyTotals[0]
                        ? `${report.currencyTotals[0].currency} ${report.currencyTotals[0].totalApprovedObligations}`
                        : "0.00"}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-[11px] uppercase">Outstanding</p>
                    <p className="mt-1 font-mono text-base font-semibold">
                      {report.currencyTotals[0]
                        ? `${report.currencyTotals[0].currency} ${report.currencyTotals[0].totalOutstanding}`
                        : "0.00"}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-[11px] uppercase">Overdue</p>
                    <p className="mt-1 font-mono text-base font-semibold">
                      {report.currencyTotals[0]
                        ? `${report.currencyTotals[0].currency} ${report.currencyTotals[0].totalOverdue}`
                        : "0.00"}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-[11px] uppercase">
                      Ageing (1-30 / 31+)
                    </p>
                    <p className="mt-1 font-mono text-base font-semibold">
                      {report.ageingCounts.DAYS_1_30} /{" "}
                      {(report.ageingCounts.DAYS_31_60 ?? 0) +
                        (report.ageingCounts.DAYS_61_90 ?? 0) +
                        (report.ageingCounts.DAYS_90_PLUS ?? 0)}
                    </p>
                  </CardContent>
                </Card>
                <Card>
                  <CardContent className="p-4">
                    <p className="text-muted-foreground text-[11px] uppercase">Pending / Paid</p>
                    <p className="mt-1 font-mono text-base font-semibold">
                      {report.paymentsAwaitingApproval} / {report.completedPayments}
                    </p>
                  </CardContent>
                </Card>
              </section>
            ) : null}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex gap-2">
                <Button
                  size="sm"
                  variant={tab === "register" ? "default" : "outline"}
                  onClick={() => setTab("register")}
                >
                  Payment Register ({report?.rows.length ?? 0})
                </Button>
                <Button
                  size="sm"
                  variant={tab === "reminders" ? "default" : "outline"}
                  onClick={() => setTab("reminders")}
                >
                  Reminders &amp; Escalations ({events.length})
                </Button>
              </div>
              {tab === "register" ? (
                <select
                  aria-label="Filter by payment status"
                  value={statusFilter}
                  onChange={(e) => setStatusFilter(e.target.value)}
                  className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                >
                  <option value="">All statuses</option>
                  {[
                    "DRAFT",
                    "PENDING_APPROVAL",
                    "APPROVED",
                    "SCHEDULED",
                    "PARTIALLY_PAID",
                    "PAID",
                    "OVERDUE",
                    "ON_HOLD",
                    "CANCELLED",
                  ].map((s) => (
                    <option key={s} value={s}>
                      {s.replaceAll("_", " ")}
                    </option>
                  ))}
                </select>
              ) : null}
            </div>

            <Card>
              <CardContent className="p-0">
                {tab === "register" ? (
                  !report || report.rows.length === 0 ? (
                    <p className="text-muted-foreground p-6 text-center text-sm">
                      No vendor payments recorded yet.
                    </p>
                  ) : (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="text-muted-foreground border-b uppercase">
                          <tr>
                            <th className="p-3">Reference</th>
                            <th className="p-3">Vendor / Account</th>
                            <th className="p-3">Terms Snapshot</th>
                            <th className="p-3">Due Date</th>
                            <th className="p-3">Paid / Total</th>
                            <th className="p-3">Status</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y">
                          {report.rows.map((p) => (
                            <tr key={p.id}>
                              <td className="p-3 font-mono font-medium">{p.paymentReference}</td>
                              <td className="p-3">
                                <div>{p.vendorName ?? "—"}</div>
                                <div className="text-muted-foreground">{p.accountName ?? "—"}</div>
                              </td>
                              <td className="p-3">
                                {p.termsSnapshotType} ({p.termsSnapshotDays}d)
                              </td>
                              <td className="p-3 font-mono">{p.dueDate}</td>
                              <td className="p-3 font-mono">
                                {p.currency} {p.amountPaid} / {p.totalAmount}
                              </td>
                              <td className="p-3">
                                <Badge variant="outline">{p.status}</Badge>
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )
                ) : events.length === 0 ? (
                  <p className="text-muted-foreground p-6 text-center text-sm">
                    No reminder or escalation events logged yet.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground border-b uppercase">
                        <tr>
                          <th className="p-3">Type</th>
                          <th className="p-3">Recipient</th>
                          <th className="p-3">Summary</th>
                          <th className="p-3">Time</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {events.map((ev) => (
                          <tr key={ev.id}>
                            <td className="p-3">
                              <Badge variant="outline">{ev.eventType}</Badge>
                            </td>
                            <td className="p-3">{ev.recipientType ?? "—"}</td>
                            <td className="p-3">{ev.messageSummary}</td>
                            <td className="text-muted-foreground p-3">
                              {new Date(ev.createdAt).toLocaleString()}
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
