"use client";

import * as React from "react";
import { AlertTriangle, CheckCircle2, Info, Play, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface ScheduleRow {
  id: string;
  jobKey: string;
  name: string;
  description: string | null;
  enabled: boolean;
  scheduleType: string;
  cronExpression: string | null;
  timezone: string;
  nextRunAt: string | null;
  lastRunAt: string | null;
}

interface HandlerInfo {
  jobKey: string;
  description: string;
  dryRunOnly: boolean;
}

interface RunRow {
  id: string;
  jobKey: string;
  executionType: string;
  status: string;
  attemptNumber: number;
  durationMs: number | null;
  errorCode: string | null;
  errorMessage: string | null;
  createdAt: string;
}

interface DeadLetterRow {
  id: string;
  automationRunId: string;
  jobKey: string;
  failureReason: string;
  retryCount: number;
  resolvedAt: string | null;
  createdAt: string;
}

function statusToSemantic(
  status: string,
): "READY" | "PROCESSED" | "IN_PROGRESS" | "PENDING" | "FAILED" | "DRAFT" {
  if (status === "SUCCEEDED") return "PROCESSED";
  if (status === "RUNNING") return "IN_PROGRESS";
  if (status === "RETRYING" || status === "PENDING") return "PENDING";
  if (status === "FAILED" || status === "DEAD_LETTERED") return "FAILED";
  return "DRAFT";
}

export default function AdminAutomationsPage() {
  const { user, loading: authLoading } = useAuth();
  const isSuperAdmin = Boolean(user?.roles.includes("SUPER_ADMIN"));

  const [executionMode, setExecutionMode] = React.useState("DRY_RUN");
  const [schedules, setSchedules] = React.useState<ScheduleRow[]>([]);
  const [handlers, setHandlers] = React.useState<HandlerInfo[]>([]);
  const [runs, setRuns] = React.useState<RunRow[]>([]);
  const [deadLetters, setDeadLetters] = React.useState<DeadLetterRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const [selectedJobKey, setSelectedJobKey] = React.useState("system.dry_run_ok");
  const [confirmRun, setConfirmRun] = React.useState(false);
  const [running, setRunning] = React.useState(false);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [schedRes, runRes, dlqRes] = await Promise.all([
        fetch("/api/v1/admin/automations/schedules", {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch("/api/v1/admin/automations/runs", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/admin/automations/dead-letters", {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);
      if (!schedRes.ok) {
        const body = (await schedRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load automation settings.");
        return;
      }
      const schedJson = (await schedRes.json()) as {
        data: { schedules: ScheduleRow[]; registeredHandlers: HandlerInfo[] };
        meta?: { executionMode?: string };
      };
      setSchedules(schedJson.data.schedules ?? []);
      setHandlers(schedJson.data.registeredHandlers ?? []);
      if (schedJson.meta?.executionMode) setExecutionMode(schedJson.meta.executionMode);

      if (runRes.ok) {
        const runJson = (await runRes.json()) as { data?: RunRow[] };
        setRuns(runJson.data ?? []);
      }
      if (dlqRes.ok) {
        const dlqJson = (await dlqRes.json()) as { data?: DeadLetterRow[] };
        setDeadLetters(dlqJson.data ?? []);
      }
    } catch {
      setError("Network error while loading automations.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && isSuperAdmin) {
      void loadAll();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, isSuperAdmin, loadAll]);

  async function handleToggleSchedule(row: ScheduleRow) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/admin/automations/schedules/${row.id}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ enabled: !row.enabled }),
    });
    if (!res.ok) {
      setError("Failed to update schedule.");
      return;
    }
    setMessage(`Schedule "${row.jobKey}" ${!row.enabled ? "enabled" : "disabled"}.`);
    await loadAll();
  }

  async function handleTriggerDryRun() {
    if (!confirmRun) return;
    setRunning(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/v1/admin/automations/runs", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          jobKey: selectedJobKey,
          confirmDryRun: true,
          maxAttempts: 3,
          payload: { source: "admin_console" },
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Failed to run diagnostic job.");
        return;
      }
      const json = (await res.json()) as { data: { run: RunRow } };
      setMessage(`DRY_RUN completed with status: ${json.data.run.status}.`);
      setConfirmRun(false);
      await loadAll();
    } finally {
      setRunning(false);
    }
  }

  async function handleResolveDeadLetter(id: string) {
    setError(null);
    const res = await fetch(`/api/v1/admin/automations/dead-letters/${id}/resolve`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Unable to resolve dead-letter record.");
      return;
    }
    setMessage("Dead-letter failure marked resolved.");
    await loadAll();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Automation Administration"
          description="Shared automation schedules, execution history, dead-letter monitoring, and safe DRY_RUN diagnostics."
          badge={<Badge variant="outline">Mode: {executionMode}</Badge>}
        />

        <div className="border-primary/25 bg-muted/40 text-muted-foreground flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            <strong>DRY_RUN mode active:</strong> manual runs execute diagnostic handlers only —
            zero real emails, zero outbound notifications, and zero external side effects occur.
            Business workflows (demo reminders, timesheets, vendor payments, job alerts) are not yet
            registered.
          </span>
        </div>

        {!authLoading && !isSuperAdmin ? (
          <EmptyState
            icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
            title="Restricted to Super Admin"
            description="Only SUPER_ADMIN accounts can inspect automation schedules, runs, and dead-letter queues."
          />
        ) : (
          <>
            {error ? (
              <div
                role="alert"
                className="border-destructive/30 bg-status-danger text-status-danger-foreground rounded-md border px-4 py-2.5 text-sm"
              >
                {error}
              </div>
            ) : null}
            {message ? (
              <div className="bg-status-success text-status-success-foreground rounded-md border px-4 py-2.5 text-sm">
                {message}
              </div>
            ) : null}

            {/* Manual DRY_RUN Execution */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Play className="h-4 w-4" aria-hidden="true" />
                  Manual DRY_RUN Diagnostic Execution
                </CardTitle>
                <CardDescription>
                  Test handler execution, retryable exponential backoff, and dead-letter creation
                  without external side effects.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
                  <select
                    aria-label="Select diagnostic handler"
                    value={selectedJobKey}
                    onChange={(e) => {
                      setSelectedJobKey(e.target.value);
                      setConfirmRun(false);
                    }}
                    className="border-input bg-background h-9 flex-1 rounded-md border px-3 text-sm"
                  >
                    {handlers.map((h) => (
                      <option key={h.jobKey} value={h.jobKey}>
                        {h.jobKey} — {h.description}
                      </option>
                    ))}
                  </select>
                  <Button
                    type="button"
                    disabled={!confirmRun || running}
                    onClick={() => void handleTriggerDryRun()}
                  >
                    {running ? "Running..." : "Execute DRY_RUN"}
                  </Button>
                </div>
                <label className="inline-flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    checked={confirmRun}
                    onChange={(e) => setConfirmRun(e.target.checked)}
                  />
                  I confirm I want to run <strong>{selectedJobKey}</strong> in{" "}
                  <strong>{executionMode}</strong> mode (no production side effects).
                </label>
              </CardContent>
            </Card>

            {/* Schedules */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Automation Schedules</CardTitle>
                <CardDescription>
                  Managed schedule definitions (Cloud Scheduler / Cloud Tasks not yet deployed).
                </CardDescription>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="text-muted-foreground text-sm">Loading schedules...</p>
                ) : schedules.length === 0 ? (
                  <p className="text-muted-foreground text-xs">
                    No schedules configured yet. Business workflows will be registered in Phases
                    D3–D6.
                  </p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground border-b">
                        <tr>
                          <th className="py-2 pr-3">Job Key</th>
                          <th className="py-2 pr-3">Schedule</th>
                          <th className="py-2 pr-3">Last Run</th>
                          <th className="py-2 pr-3">Next Run</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {schedules.map((s) => (
                          <tr key={s.id}>
                            <td className="py-2 pr-3 font-mono font-medium">{s.jobKey}</td>
                            <td className="py-2 pr-3">
                              {s.cronExpression ?? s.scheduleType} ({s.timezone})
                            </td>
                            <td className="py-2 pr-3">
                              {s.lastRunAt ? new Date(s.lastRunAt).toLocaleString() : "Never"}
                            </td>
                            <td className="py-2 pr-3">
                              {s.nextRunAt ? new Date(s.nextRunAt).toLocaleString() : "—"}
                            </td>
                            <td className="py-2 pr-3">
                              <StatusBadge
                                status={s.enabled ? "ACTIVE" : "DRAFT"}
                                label={s.enabled ? "ENABLED" : "DISABLED"}
                              />
                            </td>
                            <td className="py-2 text-right">
                              <Button
                                size="sm"
                                variant="outline"
                                onClick={() => void handleToggleSchedule(s)}
                              >
                                {s.enabled ? "Disable" : "Enable"}
                              </Button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Execution History */}
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Execution History</CardTitle>
                <CardDescription>
                  Recent automation runs (sensitive fields redacted).
                </CardDescription>
              </CardHeader>
              <CardContent>
                {runs.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No executions recorded yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-muted-foreground border-b">
                        <tr>
                          <th className="py-2 pr-3">Job Key</th>
                          <th className="py-2 pr-3">Type</th>
                          <th className="py-2 pr-3">Status</th>
                          <th className="py-2 pr-3">Attempts</th>
                          <th className="py-2 pr-3">Duration</th>
                          <th className="py-2">Error / Timestamp</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {runs.map((r) => (
                          <tr key={r.id}>
                            <td className="py-2 pr-3 font-mono">{r.jobKey}</td>
                            <td className="py-2 pr-3">{r.executionType}</td>
                            <td className="py-2 pr-3">
                              <StatusBadge status={statusToSemantic(r.status)} label={r.status} />
                            </td>
                            <td className="py-2 pr-3 font-mono">{r.attemptNumber}</td>
                            <td className="py-2 pr-3 font-mono">
                              {r.durationMs !== null ? `${r.durationMs} ms` : "—"}
                            </td>
                            <td className="text-muted-foreground py-2">
                              {r.errorCode
                                ? `${r.errorCode}: ${r.errorMessage ?? ""}`
                                : new Date(r.createdAt).toLocaleString()}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>

            {/* Dead-Letter Queue */}
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <AlertTriangle className="h-4 w-4" aria-hidden="true" />
                  Dead-Letter Failures
                </CardTitle>
                <CardDescription>
                  Exhausted retryable runs and permanent failures awaiting manual resolution.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {deadLetters.length === 0 ? (
                  <p className="text-muted-foreground text-xs">No dead-lettered jobs.</p>
                ) : (
                  <div className="divide-y text-xs">
                    {deadLetters.map((dl) => (
                      <div
                        key={dl.id}
                        className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
                      >
                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono font-semibold">{dl.jobKey}</span>
                            <Badge variant="outline">{dl.retryCount} retries</Badge>
                            {dl.resolvedAt ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700 dark:text-emerald-400">
                                <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                Resolved
                              </span>
                            ) : (
                              <Badge variant="default">Unresolved</Badge>
                            )}
                          </div>
                          <p className="text-muted-foreground">{dl.failureReason}</p>
                        </div>
                        {!dl.resolvedAt ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleResolveDeadLetter(dl.id)}
                          >
                            Mark Resolved
                          </Button>
                        ) : null}
                      </div>
                    ))}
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
