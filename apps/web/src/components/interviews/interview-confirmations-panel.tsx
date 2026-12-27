"use client";

import * as React from "react";
import { CalendarClock, Check, Copy, History, Link2, RefreshCw } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface SubmissionRef {
  id: string;
  candidateName: string | null;
}

interface InterviewSummary {
  id: string;
  submissionId: string;
  roundNumber: number;
  interviewType: string;
  scheduledAt: string;
  durationMinutes: number;
  outcome: string;
}

interface ConfirmationRecord {
  id: string;
  confirmationStatus:
    "PENDING" | "CONFIRMED" | "DECLINED" | "NO_RESPONSE" | "EXPIRED" | "CANCELLED";
  requestedAt: string;
  respondedAt: string | null;
  reminderScheduledFor: string | null;
  reminderSentAt: string | null;
  responseSource: string | null;
  declineReason: string | null;
}

interface InterviewConfirmationRow {
  interview: InterviewSummary;
  candidateName: string;
  timezone: string;
  active: ConfirmationRecord | null;
  history: ConfirmationRecord[];
}

const STATUS_BADGE_CLASS: Record<ConfirmationRecord["confirmationStatus"], string> = {
  PENDING:
    "border-amber-500/40 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300",
  CONFIRMED:
    "border-emerald-500/40 bg-emerald-50 text-emerald-800 dark:bg-emerald-950/30 dark:text-emerald-300",
  DECLINED: "border-red-500/40 bg-red-50 text-red-800 dark:bg-red-950/30 dark:text-red-300",
  NO_RESPONSE:
    "border-orange-500/40 bg-orange-50 text-orange-800 dark:bg-orange-950/30 dark:text-orange-300",
  CANCELLED:
    "border-slate-500/40 bg-slate-100 text-slate-700 dark:bg-slate-900 dark:text-slate-300",
  EXPIRED: "border-slate-400/40 bg-slate-50 text-slate-600 dark:bg-slate-900 dark:text-slate-400",
};

const STATUS_LABELS: Record<ConfirmationRecord["confirmationStatus"], string> = {
  PENDING: "Pending",
  CONFIRMED: "Confirmed",
  DECLINED: "Declined",
  NO_RESPONSE: "No response",
  CANCELLED: "Cancelled",
  EXPIRED: "Expired",
};

function formatTime(iso: string | null): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleString();
}

export function InterviewConfirmationsPanel({
  submissions,
  canWrite,
}: {
  submissions: SubmissionRef[];
  canWrite: boolean;
}) {
  const [rows, setRows] = React.useState<InterviewConfirmationRow[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [busyId, setBusyId] = React.useState<string | null>(null);
  const [generatedLinks, setGeneratedLinks] = React.useState<Record<string, string>>({});
  const [copiedId, setCopiedId] = React.useState<string | null>(null);
  const [expandedHistory, setExpandedHistory] = React.useState<Record<string, boolean>>({});

  const loadInterviews = React.useCallback(async () => {
    if (submissions.length === 0) {
      setRows([]);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const collected: InterviewConfirmationRow[] = [];
      for (const sub of submissions) {
        const ivRes = await fetch(`/api/v1/submissions/${sub.id}/interviews`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!ivRes.ok) continue;
        const ivBody = (await ivRes.json()) as { data?: InterviewSummary[] };
        for (const iv of ivBody.data ?? []) {
          let active: ConfirmationRecord | null = null;
          let history: ConfirmationRecord[] = [];
          let timezone = "Asia/Kolkata";

          const confRes = await fetch(`/api/interviews/${iv.id}/confirmation`, {
            credentials: "same-origin",
            cache: "no-store",
          });
          if (confRes.ok) {
            const confBody = (await confRes.json()) as {
              data?: {
                interview?: { timezone?: string };
                active?: ConfirmationRecord | null;
                history?: ConfirmationRecord[];
              };
            };
            active = confBody.data?.active ?? null;
            history = confBody.data?.history ?? [];
            timezone = confBody.data?.interview?.timezone ?? timezone;
          }

          collected.push({
            interview: iv,
            candidateName: sub.candidateName ?? "Candidate",
            timezone,
            active,
            history,
          });
        }
      }
      setRows(collected);
    } catch {
      setError("Unable to load interview confirmation status.");
    } finally {
      setLoading(false);
    }
  }, [submissions]);

  React.useEffect(() => {
    void loadInterviews();
  }, [loadInterviews]);

  async function requestLink(interviewId: string) {
    setBusyId(interviewId);
    setError(null);
    try {
      const res = await fetch(`/api/interviews/${interviewId}/confirmation`, {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { confirmationPath?: string | null };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? "Failed to create confirmation link.");
        return;
      }
      if (body?.data?.confirmationPath && typeof window !== "undefined") {
        setGeneratedLinks((prev) => ({
          ...prev,
          [interviewId]: `${window.location.origin}${body.data!.confirmationPath}`,
        }));
      }
      await loadInterviews();
    } finally {
      setBusyId(null);
    }
  }

  async function copyLink(interviewId: string, url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(interviewId);
      setTimeout(() => setCopiedId(null), 2000);
    } catch {
      // Clipboard API may be unavailable in restricted contexts.
    }
  }

  return (
    <Card>
      <CardHeader className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
        <div>
          <CardTitle className="flex items-center gap-2 text-base">
            <CalendarClock className="h-4 w-4" aria-hidden="true" />
            Interviews &amp; Candidate Confirmations
          </CardTitle>
          <CardDescription>
            Track 30-minute reminders (DRY_RUN mode), single-use confirmation links, and full
            response history.
          </CardDescription>
        </div>
        <Button
          size="sm"
          variant="outline"
          disabled={loading}
          onClick={() => void loadInterviews()}
        >
          <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
          {loading ? "Refreshing..." : "Refresh"}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-xs"
          >
            {error}
          </div>
        ) : null}

        {loading && rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">Loading interviews...</p>
        ) : rows.length === 0 ? (
          <p className="text-muted-foreground text-sm">
            No interviews or client demos scheduled for this job yet.
          </p>
        ) : (
          <div className="space-y-3">
            {rows.map(({ interview, candidateName, timezone, active, history }) => {
              const link = generatedLinks[interview.id];
              const isExpanded = Boolean(expandedHistory[interview.id]);
              return (
                <div key={interview.id} className="space-y-2 rounded-md border p-3 text-sm">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-medium">{candidateName}</span>
                        <Badge variant="outline">
                          R{interview.roundNumber} · {interview.interviewType.replaceAll("_", " ")}
                        </Badge>
                        {active ? (
                          <Badge
                            variant="outline"
                            className={STATUS_BADGE_CLASS[active.confirmationStatus]}
                          >
                            {STATUS_LABELS[active.confirmationStatus]}
                          </Badge>
                        ) : (
                          <Badge variant="outline" className="text-muted-foreground">
                            Not requested
                          </Badge>
                        )}
                      </div>
                      <p className="text-muted-foreground text-xs">
                        Scheduled: {formatTime(interview.scheduledAt)} ({timezone}) ·{" "}
                        {interview.durationMinutes} min · Outcome: {interview.outcome}
                      </p>
                      {active ? (
                        <p className="text-muted-foreground text-xs">
                          Requested: {formatTime(active.requestedAt)} · Responded:{" "}
                          {formatTime(active.respondedAt)} · Reminder:{" "}
                          {active.reminderSentAt
                            ? `Sent ${formatTime(active.reminderSentAt)}`
                            : active.reminderScheduledFor
                              ? `Scheduled ${formatTime(active.reminderScheduledFor)}`
                              : "—"}
                        </p>
                      ) : null}
                      {active?.declineReason ? (
                        <p className="text-xs text-red-700 dark:text-red-300">
                          Decline reason: {active.declineReason}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap gap-1.5">
                      {canWrite &&
                      interview.outcome !== "CANCELLED" &&
                      active?.confirmationStatus !== "PENDING" ? (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === interview.id}
                          onClick={() => void requestLink(interview.id)}
                        >
                          <Link2 className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          {busyId === interview.id ? "Creating..." : "Request Confirmation"}
                        </Button>
                      ) : null}
                      {history.length > 0 ? (
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() =>
                            setExpandedHistory((prev) => ({
                              ...prev,
                              [interview.id]: !prev[interview.id],
                            }))
                          }
                        >
                          <History className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                          History ({history.length})
                        </Button>
                      ) : null}
                    </div>
                  </div>

                  {link ? (
                    <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded border px-3 py-2 text-xs">
                      <span className="truncate font-mono">{link}</span>
                      <Button
                        size="sm"
                        variant="outline"
                        onClick={() => void copyLink(interview.id, link)}
                      >
                        {copiedId === interview.id ? (
                          <Check className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="mr-1 h-3.5 w-3.5" aria-hidden="true" />
                        )}
                        {copiedId === interview.id ? "Copied" : "Copy one-time link"}
                      </Button>
                    </div>
                  ) : null}

                  {isExpanded && history.length > 0 ? (
                    <div className="border-t pt-2">
                      <ul className="space-y-1 text-xs">
                        {history.map((h) => (
                          <li key={h.id} className="flex flex-wrap items-center justify-between">
                            <span className="flex items-center gap-1.5">
                              <Badge
                                variant="outline"
                                className={STATUS_BADGE_CLASS[h.confirmationStatus]}
                              >
                                {STATUS_LABELS[h.confirmationStatus]}
                              </Badge>
                              <span className="text-muted-foreground">
                                Requested {formatTime(h.requestedAt)}
                              </span>
                            </span>
                            <span className="text-muted-foreground">
                              {h.respondedAt
                                ? `Responded ${formatTime(h.respondedAt)} (${h.responseSource ?? "—"})`
                                : (h.responseSource ?? "—")}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  ) : null}
                </div>
              );
            })}
          </div>
        )}
      </CardContent>
    </Card>
  );
}
