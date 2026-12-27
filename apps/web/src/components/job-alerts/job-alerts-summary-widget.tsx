"use client";

import * as React from "react";
import Link from "next/link";
import { BellRing } from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export function JobAlertsSummaryWidget() {
  const { user } = useAuth();
  const [counts, setCounts] = React.useState<{
    alerts: number;
    lowEvidence: number;
    pendingIntakes: number;
  } | null>(null);

  const allowed = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );

  React.useEffect(() => {
    if (!allowed) return;
    let active = true;
    Promise.all([
      fetch("/api/job-alerts", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/requirement-intakes", { credentials: "same-origin", cache: "no-store" }),
    ])
      .then(async ([aRes, iRes]) => {
        if (!active) return;
        const alertsJson = aRes.ok
          ? ((await aRes.json()) as {
              data?: Array<{ status: string; evaluabilityCoverage: number }>;
            })
          : { data: [] };
        const intakesJson = iRes.ok
          ? ((await iRes.json()) as { data?: Array<{ status: string }> })
          : { data: [] };
        const openAlerts = (alertsJson.data ?? []).filter(
          (a) => a.status === "SENT_IN_APP" || a.status === "PENDING",
        );
        setCounts({
          alerts: openAlerts.length,
          lowEvidence: openAlerts.filter((a) => a.evaluabilityCoverage < 50).length,
          pendingIntakes: (intakesJson.data ?? []).filter((i) => i.status === "PENDING_REVIEW")
            .length,
        });
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [allowed]);

  if (!allowed) return null;

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <BellRing className="h-4 w-4" aria-hidden="true" />
            Intelligent Job Alerts
          </CardTitle>
          <CardDescription>
            Deterministic Phase C matches requiring human review (DRY_RUN mode).
          </CardDescription>
        </div>
        <Link
          href="/job-alerts"
          className="border-input bg-background hover:bg-accent inline-flex h-8 shrink-0 items-center rounded-md border px-3 text-xs font-medium"
        >
          Open Alerts
        </Link>
      </CardHeader>
      <CardContent>
        {!counts ? (
          <p className="text-muted-foreground text-xs">Loading alert summary...</p>
        ) : (
          <div className="grid grid-cols-3 gap-3">
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Active Alerts</p>
              <p className="mt-1 font-mono text-lg font-semibold">{counts.alerts}</p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Low Evidence</p>
              <p className="mt-1 font-mono text-lg font-semibold">{counts.lowEvidence}</p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Pending Intakes</p>
              <p className="mt-1 font-mono text-lg font-semibold">{counts.pendingIntakes}</p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
