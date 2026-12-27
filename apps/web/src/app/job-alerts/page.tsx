"use client";

import * as React from "react";
import Link from "next/link";
import { RefreshCw, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface AlertRow {
  id: string;
  jobId: string;
  jobCode: string | null;
  jobTitle: string | null;
  candidateId: string;
  candidateName: string | null;
  overallScore: number;
  evaluabilityCoverage: number;
  confidenceLevel: "HIGH" | "MEDIUM" | "LOW";
  matchedSkills: string[];
  missingSkills: string[];
  explanationSummary: string;
  status: string;
}

interface IntakeRow {
  id: string;
  sourceType: string;
  accountId: string | null;
  extractedTitle: string;
  extractedSkills: string[];
  extractedLocation: string | null;
  duplicateOfJobId: string | null;
  status: string;
  createdJobId: string | null;
}

export default function JobAlertsPage() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = React.useState<"alerts" | "intakes">("alerts");
  const [alerts, setAlerts] = React.useState<AlertRow[]>([]);
  const [intakes, setIntakes] = React.useState<IntakeRow[]>([]);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const [rawText, setRawText] = React.useState("");
  const [accountId, setAccountId] = React.useState("");

  const allowed = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canReviewIntakes = Boolean(user?.permissions.includes("intake:review"));
  const canSubmitIntakes = Boolean(user?.permissions.includes("intake:submit"));

  const load = React.useCallback(async () => {
    if (!allowed) return;
    setError(null);
    const [aRes, iRes] = await Promise.all([
      fetch("/api/job-alerts", { credentials: "same-origin", cache: "no-store" }),
      fetch("/api/requirement-intakes", { credentials: "same-origin", cache: "no-store" }),
    ]);
    if (aRes.ok) {
      const body = (await aRes.json()) as { data?: AlertRow[] };
      setAlerts(body.data ?? []);
    }
    if (iRes.ok) {
      const body = (await iRes.json()) as { data?: IntakeRow[] };
      setIntakes(body.data ?? []);
    }
  }, [allowed]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function reviewAlert(id: string, status: "REVIEWED" | "DISMISSED") {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/job-alerts/${id}/review`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (!res.ok) {
      setError("Unable to update alert status.");
      return;
    }
    setMessage(`Alert marked ${status.toLowerCase()}.`);
    await load();
  }

  async function submitIntake(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/requirement-intakes", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "PASTE",
        ...(accountId.trim() ? { accountId: accountId.trim() } : {}),
        rawText: rawText.trim(),
      }),
    });
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Failed to submit intake.");
      return;
    }
    setRawText("");
    setMessage("Requirement intake staged for human review.");
    await load();
  }

  async function decideIntake(id: string, decision: "APPROVED" | "REJECTED" | "DUPLICATE") {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/requirement-intakes/${id}/decision`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        decision,
        ...(accountId.trim() && decision === "APPROVED" ? { accountId: accountId.trim() } : {}),
      }),
    });
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Intake decision failed.");
      return;
    }
    setMessage(`Intake marked ${decision}.`);
    await load();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Intelligent Job Alerts"
          description="Explainable Phase C matches targeted to assigned recruiters, plus human-reviewed requirement intake."
          actions={
            allowed ? (
              <Button size="sm" variant="outline" onClick={() => void load()}>
                <RefreshCw className="mr-1.5 h-3.5 w-3.5" aria-hidden="true" />
                Refresh
              </Button>
            ) : null
          }
        />

        {!authLoading && !allowed ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5" aria-hidden="true" />
              Your role does not have access to candidate job alerts.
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

            <div className="flex gap-2">
              <Button
                size="sm"
                variant={tab === "alerts" ? "default" : "outline"}
                onClick={() => setTab("alerts")}
              >
                Alerts ({alerts.length})
              </Button>
              <Button
                size="sm"
                variant={tab === "intakes" ? "default" : "outline"}
                onClick={() => setTab("intakes")}
              >
                Requirement Intake Queue ({intakes.length})
              </Button>
            </div>

            {tab === "alerts" ? (
              <Card>
                <CardContent className="p-0">
                  {alerts.length === 0 ? (
                    <p className="text-muted-foreground p-6 text-center text-sm">
                      No intelligent job alerts generated yet.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {alerts.map((al) => (
                        <div
                          key={al.id}
                          className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
                        >
                          <div className="space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <Link
                                href={`/candidates/${al.candidateId}`}
                                className="font-semibold hover:underline"
                              >
                                {al.candidateName ?? "Candidate"}
                              </Link>
                              <span className="text-muted-foreground">→</span>
                              <Link
                                href={`/jobs/${al.jobId}`}
                                className="font-medium hover:underline"
                              >
                                {al.jobTitle ?? al.jobCode ?? "Job"}
                              </Link>
                              <Badge variant="outline" className="font-mono">
                                {al.overallScore}%
                              </Badge>
                              <Badge variant="secondary">
                                {al.evaluabilityCoverage}% data · {al.confidenceLevel}
                              </Badge>
                              {al.evaluabilityCoverage < 50 ? (
                                <Badge
                                  variant="outline"
                                  className="border-amber-500/50 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                                >
                                  Low Evidence — Verify Manually
                                </Badge>
                              ) : null}
                            </div>
                            <p className="text-muted-foreground text-xs">{al.explanationSummary}</p>
                          </div>
                          <div className="flex items-center gap-1.5">
                            <Badge variant="outline">{al.status}</Badge>
                            {al.status !== "REVIEWED" && al.status !== "DISMISSED" ? (
                              <>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void reviewAlert(al.id, "REVIEWED")}
                                >
                                  Mark Reviewed
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void reviewAlert(al.id, "DISMISSED")}
                                >
                                  Dismiss
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>
            ) : (
              <div className="space-y-4">
                {canSubmitIntakes ? (
                  <Card>
                    <CardHeader>
                      <CardTitle className="text-base">Submit Requirement Intake</CardTitle>
                      <CardDescription>
                        Pasted text is sanitized as untrusted input. Only authorized Manager/Super
                        Admin approval creates an active OPEN job.
                      </CardDescription>
                    </CardHeader>
                    <CardContent>
                      <form onSubmit={submitIntake} className="space-y-2">
                        <Input
                          placeholder="Account UUID (optional for draft, required on approval)"
                          value={accountId}
                          onChange={(e) => setAccountId(e.target.value)}
                        />
                        <textarea
                          required
                          rows={4}
                          minLength={10}
                          maxLength={20000}
                          placeholder="Paste vendor requirement / job description..."
                          value={rawText}
                          onChange={(e) => setRawText(e.target.value)}
                          className="border-input bg-background w-full rounded-md border px-3 py-2 text-xs"
                        />
                        <Button type="submit" size="sm">
                          Stage for Human Approval
                        </Button>
                      </form>
                    </CardContent>
                  </Card>
                ) : null}

                <Card>
                  <CardContent className="p-0">
                    {intakes.length === 0 ? (
                      <p className="text-muted-foreground p-6 text-center text-sm">
                        No requirement intakes queued yet.
                      </p>
                    ) : (
                      <div className="divide-y">
                        {intakes.map((item) => (
                          <div
                            key={item.id}
                            className="flex flex-wrap items-start justify-between gap-3 p-4 text-sm"
                          >
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-medium">{item.extractedTitle}</span>
                                <Badge variant="outline">{item.sourceType}</Badge>
                                <Badge variant="secondary">{item.status}</Badge>
                                {item.duplicateOfJobId ? (
                                  <Badge variant="warning">Likely Duplicate</Badge>
                                ) : null}
                              </div>
                              <p className="text-muted-foreground text-xs">
                                Skills: {item.extractedSkills.join(", ") || "none detected"}
                                {item.extractedLocation ? ` · ${item.extractedLocation}` : ""}
                              </p>
                            </div>
                            {canReviewIntakes && item.status === "PENDING_REVIEW" ? (
                              <div className="flex gap-1.5">
                                <Button
                                  size="sm"
                                  onClick={() => void decideIntake(item.id, "APPROVED")}
                                >
                                  Approve &amp; Activate
                                </Button>
                                <Button
                                  size="sm"
                                  variant="outline"
                                  onClick={() => void decideIntake(item.id, "DUPLICATE")}
                                >
                                  Duplicate
                                </Button>
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  onClick={() => void decideIntake(item.id, "REJECTED")}
                                >
                                  Reject
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        ))}
                      </div>
                    )}
                  </CardContent>
                </Card>
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
