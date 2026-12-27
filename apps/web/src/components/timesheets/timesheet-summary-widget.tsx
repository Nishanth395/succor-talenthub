"use client";

import * as React from "react";
import Link from "next/link";
import { Clock } from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface TimesheetSummaryData {
  expectedTimesheets: number;
  submittedTimesheets: number;
  missingTimesheets: number;
  approvedTimesheets: number;
  pendingApprovals: number;
  overdueSubmissions: number;
  rejectedOrRevision: number;
  totalApprovedHours: number;
  submissionCompliancePercent: number;
  avgApprovalTurnaroundHours: number | null;
}

export function TimesheetSummaryWidget({
  title = "Weekly Timesheets",
  description,
}: {
  title?: string;
  description?: string;
}) {
  const { user } = useAuth();
  const [data, setData] = React.useState<TimesheetSummaryData | null>(null);
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!user) return;
    let active = true;
    fetch("/api/timesheets/reports", { credentials: "same-origin", cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) return;
        const body = (await res.json()) as { data?: TimesheetSummaryData };
        if (active && body.data) setData(body.data);
      })
      .catch(() => {
        if (active) setError("Unable to load timesheet summary.");
      });
    return () => {
      active = false;
    };
  }, [user]);

  if (!user) return null;

  const isHr = user.roles.includes("HR");
  const isManager = user.roles.includes("MANAGER");
  const isAccount = user.roles.includes("ACCOUNT_TEAM");

  const defaultDesc = isHr
    ? "Organization-wide timesheet compliance, pending HR approvals, and weekly totals."
    : isManager
      ? "Team completion, overdue resources, pending reviews, and approval turnaround."
      : isAccount
        ? "Managed-account timesheet status, missing submissions, and approved client hours."
        : "Assigned resource timesheets, pending recruiter reviews, and overdue alerts.";

  return (
    <Card>
      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-3">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <Clock className="h-4 w-4" aria-hidden="true" />
            {title}
          </CardTitle>
          <CardDescription>{description ?? defaultDesc}</CardDescription>
        </div>
        <Link
          href="/timesheets"
          className="border-input bg-background hover:bg-accent inline-flex h-8 shrink-0 items-center rounded-md border px-3 text-xs font-medium"
        >
          Open Timesheets
        </Link>
      </CardHeader>
      <CardContent>
        {error ? (
          <p className="text-muted-foreground text-xs">{error}</p>
        ) : !data ? (
          <p className="text-muted-foreground text-xs">Loading timesheet metrics...</p>
        ) : (
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Expected / Submitted</p>
              <p className="mt-1 font-mono text-lg font-semibold">
                {data.submittedTimesheets}/{data.expectedTimesheets}
              </p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Missing / Overdue</p>
              <p className="mt-1 font-mono text-lg font-semibold">
                {data.missingTimesheets} / {data.overdueSubmissions}
              </p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">Pending Approvals</p>
              <p className="mt-1 font-mono text-lg font-semibold">{data.pendingApprovals}</p>
            </div>
            <div className="bg-muted/40 rounded-md border p-3">
              <p className="text-muted-foreground text-[11px] uppercase">
                {isAccount ? "Approved Hours" : "Compliance"}
              </p>
              <p className="mt-1 font-mono text-lg font-semibold">
                {isAccount ? `${data.totalApprovedHours}h` : `${data.submissionCompliancePercent}%`}
              </p>
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
