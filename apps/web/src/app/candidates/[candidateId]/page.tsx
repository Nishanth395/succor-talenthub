"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Download, FileText, Upload } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface CandidateDetail {
  id: string;
  fullName: string;
  primaryEmail: string | null;
  phoneE164: string | null;
  currentTitle: string | null;
  currentCompany: string | null;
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
}

export default function CandidateDetailPage() {
  const params = useParams<{ candidateId: string }>();
  const candidateId = params.candidateId;

  const [candidate, setCandidate] = React.useState<CandidateDetail | null>(null);
  const [resumes, setResumes] = React.useState<ResumeHistoryItem[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [uploading, setUploading] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);
  const fileInputRef = React.useRef<HTMLInputElement | null>(null);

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
      setCandidate(candJson.data);

      if (resRes.ok) {
        const resJson = (await resRes.json()) as { data: ResumeHistoryItem[] };
        setResumes(resJson.data);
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

  async function handleFileUpload(file: File) {
    setUploading(true);
    setError(null);
    setMessage(null);
    try {
      // 1. Request short-lived V4 signed PUT URL from backend (server authorizes & logs intent)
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

      // 2. Upload binary directly to private Cloud Storage bucket
      const putRes = await fetch(intent.uploadUrl, {
        method: "PUT",
        headers: intent.requiredHeaders,
        body: file,
      });
      if (!putRes.ok) {
        setError("Direct upload to private Cloud Storage failed.");
        return;
      }

      // 3. Complete upload (server verifies magic bytes, size, SHA-256 duplicate hash)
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
                <StatusBadge
                  status={candidate.status === "ACTIVE" ? "ACTIVE" : "DRAFT"}
                  label={candidate.status}
                />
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
                  <CardTitle>Profile Details</CardTitle>
                  <CardDescription>Added by {candidate.createdByName ?? "Unknown"}</CardDescription>
                </CardHeader>
                <CardContent className="space-y-3 text-sm">
                  <p>
                    <span className="text-muted-foreground">Email:</span>{" "}
                    {candidate.primaryEmail ?? "—"}
                  </p>
                  <p>
                    <span className="text-muted-foreground">Phone:</span>{" "}
                    {candidate.phoneE164 ?? "—"}
                  </p>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {candidate.skills.length > 0 ? (
                      candidate.skills.map((skill) => (
                        <Badge key={skill} variant="secondary">
                          {skill}
                        </Badge>
                      ))
                    ) : (
                      <span className="text-muted-foreground text-xs">No skills listed yet</span>
                    )}
                  </div>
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
                  Resume Version History & Attribution
                </CardTitle>
                <CardDescription>
                  Immutable history — new uploads create a new version instead of overwriting.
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
                    {resumes.map((ver) => (
                      <div
                        key={ver.id}
                        className="flex flex-col justify-between gap-3 py-3 sm:flex-row sm:items-center"
                      >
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
                          </div>
                          <p className="text-muted-foreground text-xs">
                            Uploaded by {ver.uploadedByName ?? "Unknown"} on{" "}
                            {new Date(ver.uploadedAt).toLocaleString()} ·{" "}
                            {(ver.fileSizeBytes / 1024).toFixed(1)} KB
                            {ver.sha256Hash ? ` · SHA-256 ${ver.sha256Hash.slice(0, 12)}` : ""}
                          </p>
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
                    ))}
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
