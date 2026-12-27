"use client";

import * as React from "react";
import { Check, Copy, Download, History, RefreshCw } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface TimesheetRow {
  id: string;
  candidateName: string | null;
  jobTitle: string | null;
  accountName: string | null;
  periodStart: string;
  periodEnd: string;
  expectedWeeklyHours: number;
  totalHours: number;
  status: string;
  isOverdue: boolean;
  rejectionReason: string | null;
}

interface ReportSummary {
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

interface ReminderEventRow {
  id: string;
  periodStart: string;
  reminderType: string;
  recipientType: string;
  recipientReference: string;
  deliveryStatus: string;
  scheduledAt: string;
}

const STATUS_STYLE: Record<string, string> = {
  DRAFT: "border-slate-400/40 bg-slate-50 text-slate-700",
  SUBMITTED: "border-blue-500/40 bg-blue-50 text-blue-800",
  RECRUITER_REVIEW: "border-indigo-500/40 bg-indigo-50 text-indigo-800",
  MANAGER_REVIEW: "border-purple-500/40 bg-purple-50 text-purple-800",
  HR_APPROVAL: "border-amber-500/40 bg-amber-50 text-amber-800",
  APPROVED: "border-emerald-500/40 bg-emerald-50 text-emerald-800",
  REJECTED: "border-red-500/40 bg-red-50 text-red-800",
  REVISION_REQUESTED: "border-orange-500/40 bg-orange-50 text-orange-800",
};

function csvCell(value: unknown): string {
  const s = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replaceAll('"', '""')}"`;
}

export default function TimesheetsPage() {
  const { user } = useAuth();
  const [tab, setTab] = React.useState<"timesheets" | "reminders">("timesheets");
  const [rows, setRows] = React.useState<TimesheetRow[]>([]);
  const [report, setReport] = React.useState<ReportSummary | null>(null);
  const [reminders, setReminders] = React.useState<ReminderEventRow[]>([]);
  const [statusFilter, setStatusFilter] = React.useState("");
  const [overdueOnly, setOverdueOnly] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [generatedLink, setGeneratedLink] = React.useState<string | null>(null);
  const [copied, setCopied] = React.useState(false);

  const [assignmentId, setAssignmentId] = React.useState("");
  const [periodStart, setPeriodStart] = React.useState("");
  const [expectedWeeklyHours, setExpectedWeeklyHours] = React.useState("40");
  const [generateLink, setGenerateLink] = React.useState(true);

  const canWrite = Boolean(user?.permissions.includes("timesheets:write"));
  const canRecruiterReview = Boolean(user?.permissions.includes("timesheets:review_recruiter"));
  const canManagerReview = Boolean(user?.permissions.includes("timesheets:review_manager"));
  const canHrApprove = Boolean(user?.permissions.includes("timesheets:approve_hr"));
  const isSuperAdmin = Boolean(user?.roles.includes("SUPER_ADMIN"));

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams();
      if (statusFilter) qs.set("status", statusFilter);
      if (overdueOnly) qs.set("overdueOnly", "true");

      const [tsRes, repRes, remRes] = await Promise.all([
        fetch(`/api/timesheets?${qs.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch(`/api/timesheets/reports${statusFilter ? `?status=${statusFilter}` : ""}`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch("/api/timesheets/reminders?limit=50", {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);

      if (tsRes.ok) {
        const body = (await tsRes.json()) as { data?: TimesheetRow[] };
        setRows(body.data ?? []);
      }
      if (repRes.ok) {
        const body = (await repRes.json()) as { data?: ReportSummary };
        setReport(body.data ?? null);
      }
      if (remRes.ok) {
        const body = (await remRes.json()) as { data?: ReminderEventRow[] };
        setReminders(body.data ?? []);
      }
    } catch {
      setError("Unable to load timesheets.");
    } finally {
      setLoading(false);
    }
  }, [statusFilter, overdueOnly]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    setGeneratedLink(null);
    const res = await fetch("/api/timesheets", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        assignmentId: assignmentId.trim(),
        periodStart,
        expectedWeeklyHours: Number(expectedWeeklyHours) || 40,
        generateSubmissionLink: generateLink,
      }),
    });
    const body = (await res.json().catch(() => null)) as {
      data?: { submissionPath?: string | null };
      error?: { message?: string };
    } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Failed to create draft timesheet.");
      return;
    }
    setMessage("Weekly timesheet draft created.");
    if (body?.data?.submissionPath && typeof window !== "undefined") {
      setGeneratedLink(`${window.location.origin}${body.data.submissionPath}`);
    }
    setAssignmentId("");
    await loadAll();
  }

  async function callAction(url: string, payload: Record<string, unknown>, okMsg: string) {
    setError(null);
    setMessage(null);
    const res = await fetch(url, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Timesheet action failed.");
      return;
    }
    setMessage(okMsg);
    await loadAll();
  }

  function exportCsv() {
    const headers = [
      "Candidate",
      "Account",
      "Job",
      "Period Start",
      "Period End",
      "Hours",
      "Expected",
      "Status",
      "Overdue",
    ];
    const lines = [
      headers.map(csvCell).join(","),
      ...rows.map((r) =>
        [
          r.candidateName,
          r.accountName,
          r.jobTitle,
          r.periodStart,
          r.periodEnd,
          r.totalHours,
          r.expectedWeeklyHours,
          r.status,
          r.isOverdue ? "YES" : "NO",
        ]
          .map(csvCell)
          .join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n")], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "timesheets-report.csv";
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Weekly Timesheets"
          description="Submit, review, approve, and monitor weekly resource timesheets with DRY_RUN Monday 09:00 Asia/Kolkata reminders."
          actions={
            <div className="flex gap-2">
              <Button size="sm" variant="outline" onClick={exportCsv} disabled={rows.length === 0}>
                <Download className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Export CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => void loadAll()}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </Button>
            </div>
          }
        />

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
        {generatedLink ? (
          <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-md border px-4 py-3 text-xs">
            <span className="truncate font-mono">{generatedLink}</span>
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                void navigator.clipboard.writeText(generatedLink);
                setCopied(true);
                setTimeout(() => setCopied(false), 2000);
              }}
            >
              {copied ? (
                <Check className="mr-1 h-3.5 w-3.5" />
              ) : (
                <Copy className="mr-1 h-3.5 w-3.5" />
              )}
              {copied ? "Copied" : "Copy single-use link"}
            </Button>
          </div>
        ) : null}

        {report ? (
          <section className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Card>
              <CardContent className="p-4">
                <p className="text-muted-foreground text-[11px] uppercase">Submitted / Expected</p>
                <p className="mt-1 font-mono text-xl font-semibold">
                  {report.submittedTimesheets}/{report.expectedTimesheets}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-muted-foreground text-[11px] uppercase">Missing / Overdue</p>
                <p className="mt-1 font-mono text-xl font-semibold">
                  {report.missingTimesheets} / {report.overdueSubmissions}
                </p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-muted-foreground text-[11px] uppercase">Pending Approvals</p>
                <p className="mt-1 font-mono text-xl font-semibold">{report.pendingApprovals}</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-muted-foreground text-[11px] uppercase">Approved Hours</p>
                <p className="mt-1 font-mono text-xl font-semibold">{report.totalApprovedHours}h</p>
              </CardContent>
            </Card>
            <Card>
              <CardContent className="p-4">
                <p className="text-muted-foreground text-[11px] uppercase">Compliance / Avg SLA</p>
                <p className="mt-1 font-mono text-xl font-semibold">
                  {report.submissionCompliancePercent}%{" "}
                  <span className="text-muted-foreground text-xs font-normal">
                    {report.avgApprovalTurnaroundHours !== null
                      ? `· ${report.avgApprovalTurnaroundHours}h`
                      : ""}
                  </span>
                </p>
              </CardContent>
            </Card>
          </section>
        ) : null}

        {canWrite ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Create Weekly Draft</CardTitle>
              <CardDescription>
                Generates an optional single-use submission link for external resources without an
                app account.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <form onSubmit={handleCreate} className="grid gap-3 sm:grid-cols-4">
                <Input
                  required
                  placeholder="Assignment (submission UUID)"
                  value={assignmentId}
                  onChange={(e) => setAssignmentId(e.target.value)}
                />
                <Input
                  required
                  type="date"
                  value={periodStart}
                  onChange={(e) => setPeriodStart(e.target.value)}
                />
                <Input
                  type="number"
                  min={1}
                  max={168}
                  step="0.5"
                  placeholder="Expected hrs"
                  value={expectedWeeklyHours}
                  onChange={(e) => setExpectedWeeklyHours(e.target.value)}
                />
                <div className="flex items-center gap-2">
                  <label className="flex items-center gap-1.5 text-xs">
                    <input
                      type="checkbox"
                      checked={generateLink}
                      onChange={(e) => setGenerateLink(e.target.checked)}
                    />
                    Link
                  </label>
                  <Button type="submit" size="sm" className="ml-auto">
                    Create Draft
                  </Button>
                </div>
              </form>
            </CardContent>
          </Card>
        ) : null}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2">
            <Button
              size="sm"
              variant={tab === "timesheets" ? "default" : "outline"}
              onClick={() => setTab("timesheets")}
            >
              Timesheets ({rows.length})
            </Button>
            <Button
              size="sm"
              variant={tab === "reminders" ? "default" : "outline"}
              onClick={() => setTab("reminders")}
            >
              <History className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
              Reminders &amp; Escalations ({reminders.length})
            </Button>
          </div>
          {tab === "timesheets" ? (
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter by status"
                value={statusFilter}
                onChange={(e) => setStatusFilter(e.target.value)}
                className="border-input bg-background h-8 rounded-md border px-2 text-xs"
              >
                <option value="">All statuses</option>
                {[
                  "DRAFT",
                  "SUBMITTED",
                  "RECRUITER_REVIEW",
                  "MANAGER_REVIEW",
                  "HR_APPROVAL",
                  "APPROVED",
                  "REVISION_REQUESTED",
                  "REJECTED",
                ].map((s) => (
                  <option key={s} value={s}>
                    {s.replaceAll("_", " ")}
                  </option>
                ))}
              </select>
              <label className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  checked={overdueOnly}
                  onChange={(e) => setOverdueOnly(e.target.checked)}
                />
                Overdue only
              </label>
            </div>
          ) : null}
        </div>

        <Card>
          <CardContent className="p-0">
            {loading ? (
              <p className="text-muted-foreground p-6 text-center text-sm">Loading...</p>
            ) : tab === "timesheets" ? (
              rows.length === 0 ? (
                <p className="text-muted-foreground p-6 text-center text-sm">
                  No timesheets found for your role scope.
                </p>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="text-muted-foreground border-b uppercase">
                      <tr>
                        <th className="p-3">Resource</th>
                        <th className="p-3">Account / Job</th>
                        <th className="p-3">Period</th>
                        <th className="p-3">Hours</th>
                        <th className="p-3">Status</th>
                        <th className="p-3">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y">
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td className="p-3 font-medium">
                            {r.candidateName ?? "—"}
                            {r.isOverdue ? (
                              <Badge variant="danger" className="ml-2 text-[10px]">
                                Overdue
                              </Badge>
                            ) : null}
                          </td>
                          <td className="p-3">
                            <div>{r.accountName ?? "—"}</div>
                            <div className="text-muted-foreground">{r.jobTitle ?? "—"}</div>
                          </td>
                          <td className="p-3 font-mono">
                            {r.periodStart} → {r.periodEnd}
                          </td>
                          <td className="p-3 font-mono">
                            {r.totalHours}h / {r.expectedWeeklyHours}h
                          </td>
                          <td className="p-3">
                            <Badge variant="outline" className={STATUS_STYLE[r.status] ?? ""}>
                              {r.status.replaceAll("_", " ")}
                            </Badge>
                          </td>
                          <td className="p-3">
                            <div className="flex flex-wrap gap-1">
                              {canWrite &&
                              (r.status === "DRAFT" ||
                                r.status === "REVISION_REQUESTED" ||
                                r.status === "REJECTED") ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/submit`,
                                      {},
                                      "Timesheet submitted.",
                                    )
                                  }
                                >
                                  Submit
                                </Button>
                              ) : null}
                              {(canRecruiterReview || isSuperAdmin) && r.status === "SUBMITTED" ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/review`,
                                      { stage: "RECRUITER_REVIEW" },
                                      "Moved to recruiter review.",
                                    )
                                  }
                                >
                                  Recruiter Review
                                </Button>
                              ) : null}
                              {(canManagerReview || isSuperAdmin) &&
                              r.status === "RECRUITER_REVIEW" ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/review`,
                                      { stage: "MANAGER_REVIEW" },
                                      "Moved to manager review.",
                                    )
                                  }
                                >
                                  Manager Review
                                </Button>
                              ) : null}
                              {(canHrApprove || isSuperAdmin) && r.status === "MANAGER_REVIEW" ? (
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/review`,
                                      { stage: "HR_APPROVAL" },
                                      "Moved to HR approval.",
                                    )
                                  }
                                >
                                  HR Review
                                </Button>
                              ) : null}
                              {(canHrApprove || isSuperAdmin) && r.status === "HR_APPROVAL" ? (
                                <Button
                                  size="sm"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/approve`,
                                      {},
                                      "Timesheet approved.",
                                    )
                                  }
                                >
                                  Approve
                                </Button>
                              ) : null}
                              {r.status !== "APPROVED" &&
                              r.status !== "DRAFT" &&
                              (canRecruiterReview ||
                                canManagerReview ||
                                canHrApprove ||
                                isSuperAdmin) ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() =>
                                    void callAction(
                                      `/api/timesheets/${r.id}/request-revision`,
                                      {
                                        mode: "REVISION_REQUESTED",
                                        reason: "Please verify daily hours and resubmit.",
                                      },
                                      "Revision requested.",
                                    )
                                  }
                                >
                                  Request Revision
                                </Button>
                              ) : null}
                            </div>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )
            ) : reminders.length === 0 ? (
              <p className="text-muted-foreground p-6 text-center text-sm">
                No Monday reminder or escalation events recorded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-muted-foreground border-b uppercase">
                    <tr>
                      <th className="p-3">Period</th>
                      <th className="p-3">Type</th>
                      <th className="p-3">Recipient</th>
                      <th className="p-3">Status</th>
                      <th className="p-3">Scheduled</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y">
                    {reminders.map((ev) => (
                      <tr key={ev.id}>
                        <td className="p-3 font-mono">{ev.periodStart}</td>
                        <td className="p-3">{ev.reminderType.replaceAll("_", " ")}</td>
                        <td className="p-3">
                          {ev.recipientType} · {ev.recipientReference}
                        </td>
                        <td className="p-3">
                          <Badge variant="outline">{ev.deliveryStatus}</Badge>
                        </td>
                        <td className="text-muted-foreground p-3">
                          {new Date(ev.scheduledAt).toLocaleString()}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </AppShell>
  );
}
