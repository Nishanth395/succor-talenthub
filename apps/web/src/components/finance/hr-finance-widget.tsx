"use client";

import * as React from "react";
import Link from "next/link";
import { Landmark } from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface FinanceReport {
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
}

export function HrFinanceWidget() {
  const { user } = useAuth();
  const [data, setData] = React.useState<FinanceReport | null>(null);

  const allowed = Boolean(
    user && (user.roles.includes("HR") || user.roles.includes("SUPER_ADMIN")),
  );

  React.useEffect(() => {
    if (!allowed) return;
    let active = true;
    fetch("/api/payments/reports", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { data?: FinanceReport };
        if (active && body.data) setData(body.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [allowed]);

  if (!allowed) return null;

  const primary = data?.currencyTotals[0];

  return (
    <Card>
      <CardHeader className="flex flex-col justify-between gap-2 pb-3 sm:flex-row sm:items-center">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Landmark className="h-4 w-4" aria-hidden="true" />
            Vendor Payments &amp; Finance Oversight
          </CardTitle>
          <CardDescription>
            Authorized HR &amp; Super Admin view — DRY_RUN reminders, zero automated transfers.
          </CardDescription>
        </div>
        <div className="flex flex-wrap gap-1.5">
          <Link
            href="/vendors"
            className="border-input bg-background hover:bg-accent inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium"
          >
            Vendors
          </Link>
          <Link
            href="/invoices"
            className="border-input bg-background hover:bg-accent inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium"
          >
            Invoices
          </Link>
          <Link
            href="/payments"
            className="border-input bg-background hover:bg-accent inline-flex h-8 items-center rounded-md border px-2.5 text-xs font-medium"
          >
            Payments
          </Link>
        </div>
      </CardHeader>
      <CardContent>
        {!data ? (
          <p className="text-muted-foreground text-xs">Loading finance metrics...</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Outstanding</p>
              <p className="mt-1 font-mono text-base font-semibold">
                {primary ? `${primary.currency} ${primary.totalOutstanding}` : "0.00"}
              </p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Overdue</p>
              <p className="mt-1 font-mono text-base font-semibold">
                {primary ? `${primary.currency} ${primary.totalOverdue}` : "0.00"}
              </p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Awaiting Approval</p>
              <p className="mt-1 font-mono text-base font-semibold">
                {data.paymentsAwaitingApproval}
              </p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Completed</p>
              <p className="mt-1 font-mono text-base font-semibold">{data.completedPayments}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
