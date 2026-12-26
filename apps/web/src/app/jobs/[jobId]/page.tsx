"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Send, UserPlus } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchableSelect, type SelectOption } from "@/components/shared/searchable-select";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  ALLOWED_STAGE_TRANSITIONS,
  type PipelineStageCode,
} from "@/modules/pipeline/transitions-ui";

interface JobDetail {
  id: string;
  jobCode: string;
  accountId: string;
  accountName: string | null;
  title: string;
  description: string;
  workMode: string;
  employmentType: string;
  openingsCount: number;
  priority: string;
  status: string;
  billRateMin: string | null;
  billRateMax: string | null;
  rateCurrency: string | null;
  skills: string[];
  assignedRecruiters: Array<{ userId: string; fullName: string | null; role: string }>;
}

interface AssignmentRow {
  id: string;
  userId: string;
  userName: string | null;
  assignmentRole: string;
  assignedAt: string;
  unassignedAt: string | null;
  reason: string | null;
}

interface SubmissionRow {
  id: string;
  candidateId: string;
  candidateName: string | null;
  candidateEmail: string | null;
  resumeFilename: string | null;
  submittedByName: string | null;
  stageCode: PipelineStageCode;
  isActive: boolean;
  updatedAt: string;
}

export default function JobDetailPage() {
  const params = useParams<{ jobId: string }>();
  const jobId = params.jobId;
  const { user } = useAuth();

  const [job, setJob] = React.useState<JobDetail | null>(null);
  const [assignments, setAssignments] = React.useState<AssignmentRow[]>([]);
  const [submissions, setSubmissions] = React.useState<SubmissionRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const [assigneeUserId, setAssigneeUserId] = React.useState("");
  const [submitCandidateId, setSubmitCandidateId] = React.useState("");
  const [submitNotes, setSubmitNotes] = React.useState("");
  const [recruiterOptions, setRecruiterOptions] = React.useState<SelectOption[]>([]);
  const [candidateOptions, setCandidateOptions] = React.useState<SelectOption[]>([]);

  const canAssign = Boolean(user?.permissions.includes("jobs:assign"));
  const isAssignedToThisJob = Boolean(
    user && job?.assignedRecruiters.some((r) => r.userId === user.userId),
  );
  const canWritePipeline = Boolean(
    user &&
    (user.roles.includes("SUPER_ADMIN") ||
      user.roles.includes("MANAGER") ||
      (user.roles.includes("RECRUITER") && isAssignedToThisJob)),
  );

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [jobRes, assignRes, subRes] = await Promise.all([
        fetch(`/api/v1/jobs/${jobId}`, { credentials: "same-origin", cache: "no-store" }),
        fetch(`/api/v1/jobs/${jobId}/assignments`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch(`/api/v1/jobs/${jobId}/submissions`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);
      if (!jobRes.ok) {
        const body = (await jobRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load job order.");
        return;
      }
      setJob(((await jobRes.json()) as { data: JobDetail }).data);
      if (assignRes.ok) {
        setAssignments(((await assignRes.json()) as { data: AssignmentRow[] }).data);
      }
      if (subRes.ok) {
        setSubmissions(((await subRes.json()) as { data: SubmissionRow[] }).data);
      }
    } finally {
      setLoading(false);
    }
  }, [jobId]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  React.useEffect(() => {
    if (canAssign) {
      void fetch("/api/v1/users/options?role=RECRUITER", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then((payload: { data?: Array<{ id: string; fullName: string; email: string }> }) => {
          setRecruiterOptions(
            (payload.data ?? []).map((u) => ({
              value: u.id,
              label: u.fullName,
              description: u.email,
            })),
          );
        });
    }
  }, [canAssign]);

  React.useEffect(() => {
    if (canWritePipeline) {
      void fetch("/api/v1/candidates?limit=100", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then(
          (payload: {
            data?: Array<{
              id: string;
              fullName: string;
              primaryEmail: string | null;
              currentTitle: string | null;
            }>;
          }) => {
            setCandidateOptions(
              (payload.data ?? []).map((c) => ({
                value: c.id,
                label: c.fullName,
                description:
                  [c.currentTitle, c.primaryEmail].filter(Boolean).join(" · ") || undefined,
              })),
            );
          },
        );
    }
  }, [canWritePipeline]);

  async function handleAssign(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/jobs/${jobId}/assignments`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: assigneeUserId.trim(),
        assignmentRole: "PRIMARY",
        replacePrimary: true,
      }),
    });
    if (res.ok) {
      setAssigneeUserId("");
      setMessage("Recruiter assigned.");
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to assign recruiter.");
    }
  }

  async function handleSubmitCandidate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/jobs/${jobId}/submissions`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        candidateId: submitCandidateId.trim(),
        ...(submitNotes.trim() ? { submissionNotes: submitNotes.trim() } : {}),
      }),
    });
    if (res.ok) {
      setSubmitCandidateId("");
      setSubmitNotes("");
      setMessage("Candidate submitted to pipeline.");
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to submit candidate.");
    }
  }

  async function handleTransition(submissionId: string, toStage: PipelineStageCode) {
    setError(null);
    setMessage(null);
    const res = await fetch(`/api/v1/submissions/${submissionId}/stage`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ toStage }),
    });
    if (res.ok) {
      setMessage(`Stage moved to ${toStage}.`);
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Stage transition failed.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <Link
            href="/jobs"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Jobs
          </Link>
        </div>

        {loading ? (
          <Card>
            <CardContent className="text-muted-foreground p-8 text-center text-sm">
              Loading job order...
            </CardContent>
          </Card>
        ) : error && !job ? (
          <Card>
            <CardContent className="text-destructive p-6 text-sm">{error}</CardContent>
          </Card>
        ) : job ? (
          <>
            <PageHeader
              title={job.title}
              description={`${job.jobCode} · ${job.accountName ?? "Client"} · ${job.openingsCount} opening(s)`}
              actions={
                <StatusBadge
                  status={
                    job.status === "OPEN"
                      ? "ACTIVE"
                      : job.status === "ON_HOLD"
                        ? "PENDING"
                        : job.status === "FILLED"
                          ? "PROCESSED"
                          : "DRAFT"
                  }
                  label={job.status}
                />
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
              <div className="border-primary/30 bg-primary/10 text-foreground rounded-md border px-4 py-3 text-sm">
                {message}
              </div>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Role Details</CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="whitespace-pre-wrap">{job.description}</p>
                <div className="flex flex-wrap gap-2">
                  <Badge variant="outline">{job.workMode}</Badge>
                  <Badge variant="outline">{job.employmentType}</Badge>
                  <Badge variant="outline">{job.priority}</Badge>
                  {job.billRateMin || job.billRateMax ? (
                    <Badge variant="secondary" className="font-mono">
                      Rate: {job.rateCurrency ?? ""} {job.billRateMin ?? "—"}–
                      {job.billRateMax ?? "—"}
                    </Badge>
                  ) : null}
                </div>
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <UserPlus className="h-4 w-4" aria-hidden="true" />
                  Recruiter Assignments & History
                </CardTitle>
                <CardDescription>
                  Reassignments end-date previous primary owners instead of deleting history.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {assignments.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No recruiters assigned yet.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {assignments.map((a) => (
                      <li key={a.id} className="flex items-center justify-between py-2">
                        <span>
                          {a.userName ?? a.userId}{" "}
                          <Badge variant="outline">{a.assignmentRole}</Badge>
                        </span>
                        <span className="text-muted-foreground text-xs">
                          {a.unassignedAt ? "Ended" : "Active"}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
                {canAssign ? (
                  <form onSubmit={handleAssign} className="flex flex-wrap items-center gap-2 pt-2">
                    <SearchableSelect
                      options={recruiterOptions}
                      value={assigneeUserId}
                      onChange={setAssigneeUserId}
                      placeholder="Select recruiter..."
                      searchPlaceholder="Search recruiter name or email..."
                      emptyMessage="No active recruiters found."
                      className="max-w-sm"
                    />
                    <Button type="submit" size="sm" disabled={!assigneeUserId}>
                      Assign Primary Recruiter
                    </Button>
                  </form>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Candidate Pipeline</CardTitle>
                <CardDescription>
                  Submissions pin the immutable resume snapshot used at submission time.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {canWritePipeline ? (
                  <form
                    onSubmit={handleSubmitCandidate}
                    className="grid gap-2 rounded-md border p-3 sm:grid-cols-3"
                  >
                    <SearchableSelect
                      options={candidateOptions}
                      value={submitCandidateId}
                      onChange={setSubmitCandidateId}
                      placeholder="Select candidate..."
                      searchPlaceholder="Search candidate name or email..."
                      emptyMessage="No candidates found."
                    />
                    <Input
                      placeholder="Submission notes (optional)"
                      value={submitNotes}
                      onChange={(e) => setSubmitNotes(e.target.value)}
                    />
                    <Button type="submit" size="sm" disabled={!submitCandidateId}>
                      <Send className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      Submit Candidate
                    </Button>
                  </form>
                ) : null}

                {submissions.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No candidates submitted yet.</p>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground border-b text-xs uppercase">
                        <tr>
                          <th className="py-2 pr-4">Candidate</th>
                          <th className="py-2 pr-4">Snapshot Resume</th>
                          <th className="py-2 pr-4">Stage</th>
                          <th className="py-2">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {submissions.map((sub) => {
                          const nextStages = ALLOWED_STAGE_TRANSITIONS[sub.stageCode] ?? [];
                          return (
                            <tr key={sub.id}>
                              <td className="py-2 pr-4">
                                <Link
                                  href={`/candidates/${sub.candidateId}`}
                                  className="font-medium hover:underline"
                                >
                                  {sub.candidateName ?? sub.candidateId}
                                </Link>
                              </td>
                              <td className="text-muted-foreground py-2 pr-4 text-xs">
                                {sub.resumeFilename ?? "—"}
                              </td>
                              <td className="py-2 pr-4">
                                <StatusBadge
                                  status={
                                    sub.stageCode === "HIRED"
                                      ? "PROCESSED"
                                      : sub.stageCode === "REJECTED" ||
                                          sub.stageCode === "WITHDRAWN"
                                        ? "FAILED"
                                        : sub.stageCode === "OFFER"
                                          ? "READY"
                                          : "IN_PROGRESS"
                                  }
                                  label={sub.stageCode}
                                />
                              </td>
                              <td className="py-2">
                                {canWritePipeline && nextStages.length > 0 ? (
                                  <div className="flex flex-wrap gap-1">
                                    {nextStages.map((next) => (
                                      <Button
                                        key={next}
                                        size="sm"
                                        variant="outline"
                                        onClick={() => void handleTransition(sub.id, next)}
                                      >
                                        → {next.replaceAll("_", " ")}
                                      </Button>
                                    ))}
                                  </div>
                                ) : (
                                  <span className="text-muted-foreground text-xs">—</span>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
