"use client";

import * as React from "react";
import Link from "next/link";
import { Briefcase, Plus, Search, ShieldAlert } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface JobRow {
  id: string;
  jobCode: string;
  accountId: string;
  accountName: string | null;
  title: string;
  workMode: string;
  employmentType: string;
  openingsCount: number;
  priority: string;
  status: string;
  skills: string[];
  assignedRecruiters: Array<{ userId: string; fullName: string | null; role: string }>;
}

interface AccountOption {
  id: string;
  name: string;
}

export default function JobsPage() {
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = React.useState<JobRow[]>([]);
  const [accounts, setAccounts] = React.useState<AccountOption[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [searchText, setSearchText] = React.useState("");
  const [showCreate, setShowCreate] = React.useState(false);

  const [accountId, setAccountId] = React.useState("");
  const [title, setTitle] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [skillsInput, setSkillsInput] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const canView = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("ACCOUNT_TEAM") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canCreate = Boolean(
    user &&
    (user.roles.includes("SUPER_ADMIN") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("ACCOUNT_TEAM")),
  );

  const loadJobs = React.useCallback(async (q = "") => {
    setLoading(true);
    setError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : "";
      const res = await fetch(`/api/v1/jobs${qs}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load jobs.");
        setItems([]);
        return;
      }
      const payload = (await res.json()) as { data?: JobRow[] };
      setItems(payload.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canView) {
      void loadJobs();
      if (canCreate) {
        void fetch("/api/v1/accounts", { credentials: "same-origin", cache: "no-store" })
          .then((r) => (r.ok ? r.json() : { data: [] }))
          .then((p: { data?: AccountOption[] }) => {
            const list = p.data ?? [];
            setAccounts(list);
            if (list[0]) setAccountId(list[0].id);
          });
      }
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canView, canCreate, loadJobs]);

  async function handleCreate(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const skills = skillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const res = await fetch("/api/v1/jobs", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          accountId,
          title: title.trim(),
          description: description.trim(),
          ...(skills.length > 0 ? { skills } : {}),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to create job order.");
        return;
      }
      setTitle("");
      setDescription("");
      setSkillsInput("");
      setShowCreate(false);
      await loadJobs(searchText);
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Job Orders"
          description="Active requisitions, recruiter assignments, and candidate pipelines."
          actions={
            canCreate ? (
              <Button size="sm" onClick={() => setShowCreate((v) => !v)}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {showCreate ? "Cancel" : "New Job"}
              </Button>
            ) : null
          }
        />

        {!authLoading && !canView ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Your role does not have access to job orders.</span>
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

            {showCreate ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Create Job Order</CardTitle>
                  <CardDescription>
                    Job code (`STS-YYYY-NNNN`) is assigned automatically.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCreate} className="grid gap-3">
                    <select
                      required
                      value={accountId}
                      onChange={(e) => setAccountId(e.target.value)}
                      className="border-input bg-background rounded-md border px-3 py-2 text-sm"
                    >
                      {accounts.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.name}
                        </option>
                      ))}
                    </select>
                    <Input
                      required
                      placeholder="Job title (e.g., Senior Backend Engineer)"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                    <textarea
                      required
                      minLength={10}
                      rows={3}
                      placeholder="Role description and key responsibilities..."
                      value={description}
                      onChange={(e) => setDescription(e.target.value)}
                      className="border-input bg-background rounded-md border px-3 py-2 text-sm"
                    />
                    <Input
                      placeholder="Required skills (comma separated)"
                      value={skillsInput}
                      onChange={(e) => setSkillsInput(e.target.value)}
                    />
                    <div>
                      <Button type="submit" size="sm" disabled={creating || !accountId}>
                        {creating ? "Creating..." : "Create Job"}
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            ) : null}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadJobs(searchText);
              }}
              className="flex gap-2"
            >
              <div className="relative max-w-md flex-1">
                <Search
                  className="text-muted-foreground absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                  aria-hidden="true"
                />
                <Input
                  className="pl-9"
                  placeholder="Search job titles..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
              <Button type="submit" variant="outline">
                Search
              </Button>
            </form>

            {loading ? (
              <Card>
                <CardContent className="text-muted-foreground p-8 text-center text-sm">
                  Loading jobs...
                </CardContent>
              </Card>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Briefcase className="h-6 w-6" aria-hidden="true" />}
                title="No jobs found"
                description="Create a job order under an active client account to start building pipelines."
              />
            ) : (
              <div className="grid gap-4 md:grid-cols-2">
                {items.map((job) => (
                  <Link key={job.id} href={`/jobs/${job.id}`} className="block">
                    <Card className="hover:border-primary/40 h-full transition-colors">
                      <CardHeader className="flex flex-row items-start justify-between gap-2 pb-2">
                        <div className="min-w-0">
                          <CardTitle className="truncate text-base">{job.title}</CardTitle>
                          <CardDescription className="text-xs">
                            <span className="font-mono">{job.jobCode}</span> ·{" "}
                            {job.accountName ?? "Client"}
                          </CardDescription>
                        </div>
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
                      </CardHeader>
                      <CardContent className="space-y-2 text-xs">
                        <div className="text-muted-foreground flex flex-wrap gap-2">
                          <Badge variant="outline">{job.workMode}</Badge>
                          <Badge variant="outline">{job.priority}</Badge>
                          <span>{job.openingsCount} opening(s)</span>
                        </div>
                        <div className="text-muted-foreground">
                          Assigned:{" "}
                          {job.assignedRecruiters.length > 0
                            ? job.assignedRecruiters
                                .map((r) => r.fullName ?? r.userId.slice(0, 8))
                                .join(", ")
                            : "Unassigned"}
                        </div>
                      </CardContent>
                    </Card>
                  </Link>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
