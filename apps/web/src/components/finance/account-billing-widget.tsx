"use client";

import * as React from "react";
import { Building2 } from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface BillingSummaryRow {
  accountId: string;
  accountName: string;
  currency: string;
  paymentTermsDays: number | null;
  defaultBillRateMin: string | null;
  defaultBillRateMax: string | null;
  contractReference: string | null;
  effectiveFrom: string;
}

export function AccountBillingWidget() {
  const { user } = useAuth();
  const [rows, setRows] = React.useState<BillingSummaryRow[]>([]);
  const allowed = Boolean(
    user &&
    (user.roles.includes("ACCOUNT_TEAM") ||
      user.roles.includes("HR") ||
      user.roles.includes("SUPER_ADMIN")),
  );

  React.useEffect(() => {
    if (!allowed) return;
    let active = true;
    fetch("/api/billing/account-summary", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { data?: BillingSummaryRow[] };
        if (active && body.data) setRows(body.data);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [allowed]);

  if (!allowed) return null;

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Building2 className="h-4 w-4" aria-hidden="true" />
          Client-Facing Billing Summaries
        </CardTitle>
        <CardDescription>
          Scoped strictly to managed client accounts. Vendor pay rates, vendor invoices, and
          internal margins are never exposed here.
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-muted-foreground text-xs">
            No active client billing terms for your managed accounts.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="text-muted-foreground border-b uppercase">
                <tr>
                  <th className="py-2 pr-3">Account</th>
                  <th className="py-2 pr-3">Contract Ref</th>
                  <th className="py-2 pr-3">Terms</th>
                  <th className="py-2">Currency / Bill Range</th>
                </tr>
              </thead>
              <tbody className="divide-y">
                {rows.map((r, i) => (
                  <tr key={`${r.accountId}-${i}`}>
                    <td className="py-2 pr-3 font-medium">{r.accountName}</td>
                    <td className="py-2 pr-3 font-mono">{r.contractReference ?? "—"}</td>
                    <td className="py-2 pr-3">
                      <Badge variant="outline">
                        {r.paymentTermsDays !== null ? `Net ${r.paymentTermsDays}` : "—"}
                      </Badge>
                    </td>
                    <td className="py-2 font-mono">
                      {r.currency} {r.defaultBillRateMin ?? "—"}–{r.defaultBillRateMax ?? "—"}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
