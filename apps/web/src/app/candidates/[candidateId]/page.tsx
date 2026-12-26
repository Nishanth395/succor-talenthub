"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download, Edit3, FileText, Upload } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { type ExperienceBand, getExperienceBandLabel } from "@/modules/candidates/experience-bands";
import {
  AVAILABILITY_STATUS_OPTIONS,
  EMPLOYMENT_PREFERENCE_OPTIONS,
  formatAvailabilityStatus,
  formatEmploymentPreference,
  formatSuitabilityStatus,
  SUITABILITY_STATUS_OPTIONS,
  suitabilitySemanticStatus,
} from "@/modules/candidates/labels";
import type {
  AvailabilityStatus,
  EmploymentPreference,
  SuitabilityStatus,
} from "@/modules/candidates/schemas";

interface CandidateDetail {
  id: string;
  fullName: string;
  primaryEmail: string | null;
  phoneE164: string | null;
  currentTitle: string | null;
  currentCompany: string | null;
  totalExperienceYears: string | null;
  experienceBand: ExperienceBand | null;
  noticePeriodDays: number | null;
  workAuthorization: string | null;
  employmentPreferences: EmploymentPreference[];
  availabilityDate: string | null;
  availabilityStatus: AvailabilityStatus;
  isBench: boolean;
  benchStartDate: string | null;
  benchNotes: string | null;
  status: string;
  skills: string[];
  createdByName?: string | null;
}

interface ResumeHistoryItem {
  id: string;
  versionNumber: number;
  originalFilename: string;
  mimeType: string;
  fileSizeBytes: number;
  sourceChannel: string;
  uploadedByName?: string | null;
  uploadedAt: string;
  parseStatus: "PENDING_UPLOAD" | "UPLOADED" | "PARSING" | "PROCESSED" | "FAILED";
  sha256Hash: string | null;
  suitabilityStatus: SuitabilityStatus;
  suitabilityReason: string | null;
  suitabilityReviewedByName?: string | null;
  suitabilityReviewedAt: string | null;
}

interface SuitabilityDraft {
  status: SuitabilityStatus;
  reason: string;
}

export default function CandidateDetailPage() {
  const params = useParams<{ candidateId: string }>();
  const candidateId = params.candidateId;
  const { user } = useAuth();

  const canWriteCandidate = Boolean(user?.permissions.includes("candidates:write"));
  const canWriteResume = Boolean(user?.permissions.includes("resumes:write"));

  const [candidate, setCandidate] = React.useState<CandidateDetail | null>(null);
  const [resumes, setResumes] = React.useState<ResumeHistoryItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

  // Enrichment edit state
  const [editing, setEditing] = React.useState(false);
  const [savingProfile, setSavingProfile] = React.useState(false);
  const [editExp, setEditExp] = React.useState("");
  const [editNotice, setEditNotice] = React.useState("");
  const [editWorkAuth, setEditWorkAuth] = React.useState("");
  const [editPrefs, setEditPrefs] = React.useState<EmploymentPreference[]>([]);
  const [editAvailStatus, setEditAvailStatus] = React.useState<AvailabilityStatus>("UNKNOWN");
  const [editAvailDate, setEditAvailDate] = React.useState("");
  const [editIsBench, setEditIsBench] = React.useState(false);
  const [editBenchDate, setEditBenchDate] = React.useState("");
  const [editBenchNotes, setEditBenchNotes] = React.useState("");

  // Per-resume suitability drafts
  const [drafts, setDrafts] = React.useState<Record<string, SuitabilityDraft>>({});
  const [savingSuitabilityId, setSavingSuitabilityId] = React.useState<string | null>(null);

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [candRes, resRes] = await Promise.all([
        fetch(`/api/v1/candidates/${candidateId}`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch(`/api/v1/candidates/${candidateId}/resumes`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);

      if (!candRes.ok) {
        const body = (await candRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load candidate.");
        return;
      }

      const candJson = (await candRes.json()) as { data: CandidateDetail };
      const c = candJson.data;
      setCandidate(c);
      setEditExp(c.totalExperienceYears ?? "");
      setEditNotice(c.noticePeriodDays !== null ? String(c.noticePeriodDays) : "");
      setEditWorkAuth(c.workAuthorization ?? "");
      setEditPrefs(c.employmentPreferences ?? []);
      setEditAvailStatus(c.availabilityStatus ?? "UNKNOWN");
      setEditAvailDate(c.availabilityDate ?? "");
      setEditIsBench(Boolean(c.isBench));
      setEditBenchDate(c.benchStartDate ?? "");
      setEditBenchNotes(c.benchNotes ?? "");

      if (resRes.ok) {
        const resJson = (await resRes.json()) as { data: ResumeHistoryItem[] };
        setResumes(resJson.data);
        const nextDrafts: Record<string, SuitabilityDraft> = {};
        for (const r of resJson.data) {
          nextDrafts[r.id] = {
            status: r.suitabilityStatus,
            reason: r.suitabilityReason ?? "",
          };
        }
        setDrafts(nextDrafts);
      }
    } catch {
      setError("Network error while loading candidate details.");
    } finally {
      setLoading(false);
    }
  }, [candidateId]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  function toggleEditPref(pref: EmploymentPreference) {
    setEditPrefs((prev) =>
      prev.includes(pref) ? prev.filter((p) => p !== pref) : [...prev, pref],
    );
  }

  async function handleSaveEnrichment(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSavingProfile(true);
    setError(null);
    setMessage(null);
    try {
      const parsedExp = editExp.trim() ? Number(editExp.trim()) : null;
      const parsedNotice = editNotice.trim() ? Number(editNotice.trim()) : null;
      const res = await fetch(`/api/v1/candidates/${candidateId}`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          totalExperienceYears: parsedExp !== null && Number.isFinite(parsedExp) ? parsedExp : null,
          noticePeriodDays:
            parsedNotice !== null && Number.isFinite(parsedNotice) ? parsedNotice : null,
          workAuthorization: editWorkAuth.trim() || null,
          employmentPreferences: editPrefs,
          availabilityStatus: editAvailStatus,
          availabilityDate: editAvailDate || null,
          isBench: editIsBench,
          benchStartDate: editIsBench ? editBenchDate || null : null,
          benchNotes: editIsBench ? editBenchNotes.trim() || null : null,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Failed to update candidate profile.");
        return;
      }
      setEditing(false);
      setMessage("Candidate preferences, availability, and bench status updated.");
      await loadAll();
    } finally {
      setSavingProfile(false);
    }
  }

  async function handleSaveSuitability(resumeVersionId: string) {
    const draft = drafts[resumeVersionId];
    if (!draft) return;
    setSavingSuitabilityId(resumeVersionId);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch(`/api/v1/resumes/${resumeVersionId}/suitability`, {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          suitabilityStatus: draft.status,
          reason: draft.reason.trim() || null,
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to save resume suitability review.");
        return;
      }
      setMessage("Resume suitability review recorded. File remains retained in history.");
      await loadAll();
    } finally {
      setSavingSuitabilityId(null);
    }
  }

  async function handleFileUpload(file: File) {
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      const intentRes = await fetch("/api/v1/resumes/upload-intent", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          candidateId,
          filename: file.name,
          mimeType: file.type,
          fileSizeBytes: file.size,
          sourceChannel: "WEB_UPLOAD",
        }),
      });
      if (!intentRes.ok) {
        const body = (await intentRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Failed to initiate resume upload.");
        return;
      }
      const { data: intent } = (await intentRes.json()) as {
        data: {
          resumeVersionId: string;
          uploadUrl: string;
          requiredHeaders: Record<string, string>;
        };
      };

      const putRes = await fetch(intent.uploadUrl, {
        method: "PUT",
        headers: intent.requiredHeaders,
        body: file,
      });
      if (!putRes.ok) {
        setError("Direct upload to private Cloud Storage failed.");
        return;
      }

      const completeRes = await fetch(`/api/v1/resumes/${intent.resumeVersionId}/complete`, {
        method: "POST",
        credentials: "same-origin",
      });
      if (!completeRes.ok) {
        const body = (await completeRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Upload verification failed.");
        return;
      }

      const completeJson = (await completeRes.json()) as {
        data: { duplicateDetected: boolean };
      };
      setMessage(
        completeJson.data.duplicateDetected
          ? "Resume uploaded. Note: an identical file hash already exists in TalentHub."
          : "Resume uploaded and verified in private Cloud Storage.",
      );
      await loadAll();
    } finally {
      setUploading(false);
      if (fileInputRef.current) fileInputRef.current.value = "";
    }
  }

  async function handleDownload(resumeVersionId: string) {
    setError(null);
    const res = await fetch(`/api/v1/resumes/${resumeVersionId}/download-url`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Unable to issue signed download URL.");
      return;
    }
    const { data } = (await res.json()) as { data: { downloadUrl: string } };
    window.open(data.downloadUrl, "_blank", "noopener,noreferrer");
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <Link
          href="/candidates"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Candidates
        </Link>

        {loading ? (
          <p className="text-muted-foreground text-sm">Loading candidate...</p>
        ) : error && !candidate ? (
          <EmptyState title="Unable to load candidate" description={error} />
        ) : candidate ? (
          <>
            <PageHeader
              title={candidate.fullName}
              description={
                [candidate.currentTitle, candidate.currentCompany].filter(Boolean).join(" · ") ||
                "Candidate profile"
              }
              badge={
                <div className="flex flex-wrap items-center gap-1.5">
                  <StatusBadge
                    status={candidate.status === "ACTIVE" ? "ACTIVE" : "DRAFT"}
                    label={candidate.status}
                  />
                  {candidate.isBench ? <Badge variant="default">Bench Resource</Badge> : null}
                  {candidate.experienceBand ? (
                    <Badge variant="outline">
                      {getExperienceBandLabel(candidate.experienceBand)}
                    </Badge>
                  ) : null}
                </div>
              }
              actions={
                canWriteCandidate ? (
                  <Button variant="outline" size="sm" onClick={() => setEditing((v) => !v)}>
                    <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                    {editing ? "Close Editor" : "Edit Preferences & Bench"}
                  </Button>
                ) : null
              }
            />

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

            <div className="grid gap-4 md:grid-cols-3">
              <Card className="md:col-span-2">
                <CardHeader>
                  <CardTitle>Profile, Preferences & Bench Status</CardTitle>
                  <CardDescription>Added by {candidate.createdByName ?? "Unknown"}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-4 text-sm">
                  {editing ? (
                    <form onSubmit={handleSaveEnrichment} className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Total Experience (years)
                          </label>
                          <Input
                            type="number"
                            min="0"
                            max="60"
                            step="0.5"
                            value={editExp}
                            onChange={(e) => setEditExp(e.target.value)}
                            disabled={savingProfile}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Notice Period (days)
                          </label>
                          <Input
                            type="number"
                            min="0"
                            max="365"
                            value={editNotice}
                            onChange={(e) => setEditNotice(e.target.value)}
                            disabled={savingProfile}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Work Authorization (separate from preference)
                          </label>
                          <Input
                            placeholder="e.g., Citizen, GC, H1B"
                            value={editWorkAuth}
                            onChange={(e) => setEditWorkAuth(e.target.value)}
                            disabled={savingProfile}
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Availability Status
                          </label>
                          <select
                            aria-label="Edit availability status"
                            value={editAvailStatus}
                            onChange={(e) =>
                              setEditAvailStatus(e.target.value as AvailabilityStatus)
                            }
                            disabled={savingProfile}
                            className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                          >
                            {AVAILABILITY_STATUS_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">Availability Date</label>
                          <Input
                            type="date"
                            value={editAvailDate}
                            onChange={(e) => setEditAvailDate(e.target.value)}
                            disabled={savingProfile}
                          />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-4">
                        <span className="text-muted-foreground text-xs font-medium">
                          Employment Preferences:
                        </span>
                        {EMPLOYMENT_PREFERENCE_OPTIONS.map((opt) => (
                          <label
                            key={opt.value}
                            className="inline-flex items-center gap-1.5 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={editPrefs.includes(opt.value)}
                              onChange={() => toggleEditPref(opt.value)}
                              disabled={savingProfile}
                            />
                            {opt.label}
                          </label>
                        ))}
                      </div>

                      <div className="border-border bg-muted/30 space-y-3 rounded-md border p-3">
                        <label className="inline-flex items-center gap-2 text-sm font-medium">
                          <input
                            type="checkbox"
                            checked={editIsBench}
                            onChange={(e) => setEditIsBench(e.target.checked)}
                            disabled={savingProfile}
                          />
                          On Bench
                        </label>
                        {editIsBench ? (
                          <div className="grid gap-3 sm:grid-cols-2">
                            <div className="space-y-1">
                              <label className="text-muted-foreground text-xs">
                                Bench Start Date
                              </label>
                              <Input
                                type="date"
                                value={editBenchDate}
                                onChange={(e) => setEditBenchDate(e.target.value)}
                                disabled={savingProfile}
                              />
                            </div>
                            <div className="space-y-1">
                              <label className="text-muted-foreground text-xs">Bench Notes</label>
                              <Input
                                placeholder="Readiness notes, preferred locations..."
                                value={editBenchNotes}
                                onChange={(e) => setEditBenchNotes(e.target.value)}
                                disabled={savingProfile}
                              />
                            </div>
                          </div>
                        ) : null}
                      </div>

                      <div className="flex gap-2">
                        <Button type="submit" disabled={savingProfile}>
                          {savingProfile ? "Saving..." : "Save Changes"}
                        </Button>
                        <Button
                          type="button"
                          variant="outline"
                          onClick={() => setEditing(false)}
                          disabled={savingProfile}
                        >
                          Cancel
                        </Button>
                      </div>
                    </form>
                  ) : (
                    <>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <p>
                          <span className="text-muted-foreground">Email:</span>{" "}
                          {candidate.primaryEmail ?? "—"}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Phone:</span>{" "}
                          {candidate.phoneE164 ?? "—"}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Experience:</span>{" "}
                          {candidate.totalExperienceYears !== null
                            ? `${candidate.totalExperienceYears} yrs`
                            : "—"}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Work Authorization:</span>{" "}
                          {candidate.workAuthorization ?? "—"}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Availability:</span>{" "}
                          {formatAvailabilityStatus(candidate.availabilityStatus)}
                          {candidate.availabilityDate ? ` (${candidate.availabilityDate})` : ""}
                        </p>
                        <p>
                          <span className="text-muted-foreground">Notice Period:</span>{" "}
                          {candidate.noticePeriodDays !== null
                            ? `${candidate.noticePeriodDays} days`
                            : "—"}
                        </p>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-muted-foreground mr-1 text-xs">
                          Employment Preferences:
                        </span>
                        {candidate.employmentPreferences.length > 0 ? (
                          candidate.employmentPreferences.map((pref) => (
                            <Badge key={pref} variant="outline">
                              {formatEmploymentPreference(pref)}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-muted-foreground text-xs">Not specified</span>
                        )}
                      </div>

                      {candidate.isBench ? (
                        <div className="border-border bg-muted/30 rounded-md border p-3 text-xs">
                          <div className="font-medium">
                            Bench Resource
                            {candidate.benchStartDate ? ` · Since ${candidate.benchStartDate}` : ""}
                          </div>
                          {candidate.benchNotes ? (
                            <p className="text-muted-foreground mt-1">{candidate.benchNotes}</p>
                          ) : null}
                        </div>
                      ) : null}

                      <div className="flex flex-wrap gap-1.5 pt-1">
                        {candidate.skills.length > 0 ? (
                          candidate.skills.map((skill) => (
                            <Badge key={skill} variant="secondary">
                              {skill}
                            </Badge>
                          ))
                        ) : (
                          <span className="text-muted-foreground text-xs">
                            No skills listed yet
                          </span>
                        )}
                      </div>
                    </>
                  )}
                </CardContent>
              </Card>

              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2">
                    <Upload className="h-4 w-4" aria-hidden="true" />
                    Upload Resume
                  </CardTitle>
                  <CardDescription>
                    PDF or DOCX, max 10 MB. Stored privately with permanent uploader attribution.
                    Unsuitable resumes are retained for audit and future reference.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-3">
                  <Input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
                    disabled={uploading}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      if (file) void handleFileUpload(file);
                    }}
                  />
                  {uploading ? (
                    <p className="text-muted-foreground text-xs">
                      Uploading & verifying checksum...
                    </p>
                  ) : null}
                </CardContent>
              </Card>
            </div>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <FileText className="h-4 w-4" aria-hidden="true" />
                  Resume Version History, Attribution & Suitability Review
                </CardTitle>
                <CardDescription>
                  Immutable history — new uploads create a new version instead of overwriting.
                  Suitability classification is independent of job submission rejections and never
                  deletes uploaded files.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {resumes.length === 0 ? (
                  <EmptyState
                    title="No resumes uploaded yet"
                    description="Upload a PDF or DOCX resume to start the version history."
                  />
                ) : (
                  <div className="divide-y">
                    {resumes.map((ver) => {
                      const draft = drafts[ver.id] ?? {
                        status: ver.suitabilityStatus,
                        reason: ver.suitabilityReason ?? "",
                      };
                      const needsReason = draft.status === "UNSUITABLE" || draft.status === "HOLD";
                      return (
                        <div key={ver.id} className="space-y-3 py-4">
                          <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
                            <div className="space-y-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="font-mono text-xs font-semibold">
                                  v{ver.versionNumber}
                                </span>
                                <span className="text-sm font-medium">{ver.originalFilename}</span>
                                <Badge variant="outline">{ver.sourceChannel}</Badge>
                                <StatusBadge
                                  status={ver.parseStatus === "FAILED" ? "FAILED" : "READY"}
                                  label={ver.parseStatus}
                                />
                                <StatusBadge
                                  status={suitabilitySemanticStatus(ver.suitabilityStatus)}
                                  label={`Suitability: ${formatSuitabilityStatus(ver.suitabilityStatus)}`}
                                />
                              </div>
                              <p className="text-muted-foreground text-xs">
                                Uploaded by {ver.uploadedByName ?? "Unknown"} on{" "}
                                {new Date(ver.uploadedAt).toLocaleString()} ·{" "}
                                {(ver.fileSizeBytes / 1024).toFixed(1)} KB
                                {ver.sha256Hash ? ` · SHA-256 ${ver.sha256Hash.slice(0, 12)}` : ""}
                              </p>
                              {ver.suitabilityReviewedByName || ver.suitabilityReason ? (
                                <p className="text-muted-foreground text-xs">
                                  Review: {ver.suitabilityReason ?? "No notes"}
                                  {ver.suitabilityReviewedByName
                                    ? ` — ${ver.suitabilityReviewedByName}`
                                    : ""}
                                  {ver.suitabilityReviewedAt
                                    ? ` (${new Date(ver.suitabilityReviewedAt).toLocaleString()})`
                                    : ""}
                                </p>
                              ) : null}
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => void handleDownload(ver.id)}
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              Download
                            </Button>
                          </div>

                          {canWriteResume ? (
                            <div className="border-border bg-muted/20 flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center">
                              <select
                                aria-label={`Suitability status for version ${ver.versionNumber}`}
                                value={draft.status}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [ver.id]: {
                                      ...draft,
                                      status: e.target.value as SuitabilityStatus,
                                    },
                                  }))
                                }
                                className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                              >
                                {SUITABILITY_STATUS_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                              <Input
                                className="h-8 flex-1 text-xs"
                                placeholder={
                                  needsReason
                                    ? "Reason required for Unsuitable / Hold..."
                                    : "Optional review note..."
                                }
                                value={draft.reason}
                                onChange={(e) =>
                                  setDrafts((prev) => ({
                                    ...prev,
                                    [ver.id]: { ...draft, reason: e.target.value },
                                  }))
                                }
                              />
                              <Button
                                size="sm"
                                variant="secondary"
                                disabled={savingSuitabilityId === ver.id}
                                onClick={() => void handleSaveSuitability(ver.id)}
                              >
                                {savingSuitabilityId === ver.id ? "Saving..." : "Save Review"}
                              </Button>
                            </div>
                          ) : null}
                        </div>
                      );
                    })}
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
