"use client";

import * as React from "react";
import Link from "next/link";
import { Plus, Search, ShieldAlert, Users } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface CandidateRow {
  id: string;
  fullName: string;
  primaryEmail: string | null;
  phoneE164: string | null;
  currentTitle: string | null;
  currentCompany: string | null;
  totalExperienceYears: string | null;
  status: "ACTIVE" | "DO_NOT_CONTACT" | "PLACED" | "ARCHIVED";
  skills: string[];
  resumeCount: number;
  createdByName?: string | null;
  updatedAt: string;
}

export default function CandidatesPage() {
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = React.useState<CandidateRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [searchText, setSearchText] = React.useState("");
  const [showCreate, setShowCreate] = React.useState(false);

  const [fullName, setFullName] = React.useState("");
  const [primaryEmail, setPrimaryEmail] = React.useState("");
  const [phoneE164, setPhoneE164] = React.useState("");
  const [currentTitle, setCurrentTitle] = React.useState("");
  const [skillsInput, setSkillsInput] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const canBrowseShared = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canCreate = Boolean(user?.permissions.includes("candidates:write"));

  const loadCandidates = React.useCallback(async (query = "") => {
    setLoading(true);
    setError(null);
    try {
      const qs = query.trim() ? `?q=${encodeURIComponent(query.trim())}` : "";
      const response = await fetch(`/api/v1/candidates${qs}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load candidates.");
        setItems([]);
        return;
      }
      const payload = (await response.json()) as { data?: CandidateRow[] };
      setItems(payload.data ?? []);
    } catch {
      setError("Network error while loading candidates.");
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canBrowseShared) {
      void loadCandidates();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canBrowseShared, loadCandidates]);

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const skills = skillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const response = await fetch("/api/v1/candidates", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          fullName: fullName.trim(),
          ...(primaryEmail.trim() ? { primaryEmail: primaryEmail.trim() } : {}),
          ...(phoneE164.trim() ? { phoneE164: phoneE164.trim() } : {}),
          ...(currentTitle.trim() ? { currentTitle: currentTitle.trim() } : {}),
          ...(skills.length > 0 ? { skills } : {}),
        }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to create candidate.");
        return;
      }
      setFullName("");
      setPrimaryEmail("");
      setPhoneE164("");
      setCurrentTitle("");
      setSkillsInput("");
      setShowCreate(false);
      await loadCandidates(searchText);
    } finally {
      setCreating(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Candidates"
          description="Shared candidate database with duplicate detection and permanent resume uploader attribution."
          badge={<Badge variant="outline">Shared Pool</Badge>}
          actions={
            canCreate ? (
              <Button onClick={() => setShowCreate((v) => !v)}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add Candidate
              </Button>
            ) : null
          }
        />

        {!authLoading && !canBrowseShared ? (
          <EmptyState
            icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
            title="Restricted Access"
            description="Only authorized Recruiters, Managers, and Super Admins can browse the unrestricted shared candidate database. Account Team visibility is restricted to candidates submitted to managed accounts."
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

            {showCreate ? (
              <Card>
                <CardHeader>
                  <CardTitle>Create Candidate</CardTitle>
                  <CardDescription>
                    After saving, open the candidate profile to upload PDF or DOCX resumes directly
                    to private Cloud Storage.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form
                    onSubmit={handleCreate}
                    className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
                  >
                    <Input
                      required
                      placeholder="Full name"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      disabled={creating}
                    />
                    <Input
                      type="email"
                      placeholder="Primary email"
                      value={primaryEmail}
                      onChange={(e) => setPrimaryEmail(e.target.value)}
                      disabled={creating}
                    />
                    <Input
                      placeholder="Phone (+919876543210)"
                      value={phoneE164}
                      onChange={(e) => setPhoneE164(e.target.value)}
                      disabled={creating}
                    />
                    <Input
                      placeholder="Current title"
                      value={currentTitle}
                      onChange={(e) => setCurrentTitle(e.target.value)}
                      disabled={creating}
                    />
                    <Input
                      placeholder="Skills (comma separated)"
                      value={skillsInput}
                      onChange={(e) => setSkillsInput(e.target.value)}
                      disabled={creating}
                    />
                    <div className="flex gap-2">
                      <Button type="submit" disabled={creating}>
                        {creating ? "Saving..." : "Save Candidate"}
                      </Button>
                      <Button
                        type="button"
                        variant="outline"
                        onClick={() => setShowCreate(false)}
                        disabled={creating}
                      >
                        Cancel
                      </Button>
                    </div>
                  </form>
                </CardContent>
              </Card>
            ) : null}

            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadCandidates(searchText);
              }}
              className="flex flex-col gap-2 sm:flex-row"
            >
              <div className="relative flex-1">
                <Search
                  className="text-muted-foreground absolute left-3 top-2.5 h-4 w-4"
                  aria-hidden="true"
                />
                <Input
                  className="pl-9"
                  placeholder="Search by name, email, title, or company..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                />
              </div>
              <Button type="submit" variant="secondary">
                Search
              </Button>
            </form>

            {loading ? (
              <p className="text-muted-foreground text-sm">Loading candidates...</p>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" aria-hidden="true" />}
                title="No candidates found"
                description="Add your first candidate to build the shared TalentHub pool."
              />
            ) : (
              <Card>
                <CardContent className="pt-5">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground border-b text-xs">
                        <tr>
                          <th className="py-2 pr-4 font-medium">Candidate</th>
                          <th className="py-2 pr-4 font-medium">Title</th>
                          <th className="py-2 pr-4 font-medium">Skills</th>
                          <th className="py-2 pr-4 font-medium">Resumes</th>
                          <th className="py-2 pr-4 font-medium">Status</th>
                          <th className="py-2 text-right font-medium">Added By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {items.map((row) => (
                          <tr key={row.id}>
                            <td className="py-3 pr-4">
                              <Link
                                href={`/candidates/${row.id}`}
                                className="text-foreground font-medium hover:underline"
                              >
                                {row.fullName}
                              </Link>
                              <p className="text-muted-foreground text-xs">
                                {row.primaryEmail ?? row.phoneE164 ?? "No contact yet"}
                              </p>
                            </td>
                            <td className="text-muted-foreground py-3 pr-4 text-xs">
                              {row.currentTitle ?? "—"}
                            </td>
                            <td className="py-3 pr-4">
                              <div className="flex flex-wrap gap-1">
                                {row.skills.slice(0, 4).map((skill) => (
                                  <Badge key={skill} variant="secondary">
                                    {skill}
                                  </Badge>
                                ))}
                              </div>
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs">{row.resumeCount}</td>
                            <td className="py-3 pr-4">
                              <StatusBadge
                                status={row.status === "ACTIVE" ? "ACTIVE" : "DRAFT"}
                                label={row.status}
                              />
                            </td>
                            <td className="text-muted-foreground py-3 text-right text-xs">
                              {row.createdByName ?? "—"}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            )}
          </>
        )}
      </div>
    </AppShell>
  );
}
