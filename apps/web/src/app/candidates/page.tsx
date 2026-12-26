"use client";

import * as React from "react";
import Link from "next/link";
import { Filter, Plus, RotateCcw, Search, ShieldAlert, Users } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { SearchableSelect, type SelectOption } from "@/components/shared/searchable-select";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  EXPERIENCE_BAND_DEFINITIONS,
  type ExperienceBand,
  getExperienceBandLabel,
} from "@/modules/candidates/experience-bands";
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

type ViewTab = "SHARED" | "MY_CANDIDATES" | "MY_UPLOADS" | "BENCH";

interface CandidateRow {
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
  status: "ACTIVE" | "DO_NOT_CONTACT" | "PLACED" | "ARCHIVED";
  skills: string[];
  resumeCount: number;
  latestSuitabilityStatus: SuitabilityStatus | null;
  latestUploaderName: string | null;
  createdByName?: string | null;
  updatedAt: string;
}

interface FilterState {
  q: string;
  skills: string;
  experienceBand: string;
  minExperience: string;
  maxExperience: string;
  employmentPreferences: EmploymentPreference[];
  availabilityStatus: string;
  suitabilityStatus: string;
  createdBy: string;
  uploadedBy: string;
}

const EMPTY_FILTERS: FilterState = {
  q: "",
  skills: "",
  experienceBand: "",
  minExperience: "",
  maxExperience: "",
  employmentPreferences: [],
  availabilityStatus: "",
  suitabilityStatus: "",
  createdBy: "",
  uploadedBy: "",
};

export default function CandidatesPage() {
  const { user, loading: authLoading } = useAuth();
  const [items, setItems] = React.useState<CandidateRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [activeTab, setActiveTab] = React.useState<ViewTab>("SHARED");
  const [showFilters, setShowFilters] = React.useState(false);
  const [filters, setFilters] = React.useState<FilterState>(EMPTY_FILTERS);
  const [recruiterOptions, setRecruiterOptions] = React.useState<SelectOption[]>([]);
  const [showCreate, setShowCreate] = React.useState(false);

  // Create form state
  const [fullName, setFullName] = React.useState("");
  const [primaryEmail, setPrimaryEmail] = React.useState("");
  const [phoneE164, setPhoneE164] = React.useState("");
  const [currentTitle, setCurrentTitle] = React.useState("");
  const [skillsInput, setSkillsInput] = React.useState("");
  const [totalExpInput, setTotalExpInput] = React.useState("");
  const [noticePeriodInput, setNoticePeriodInput] = React.useState("");
  const [workAuthInput, setWorkAuthInput] = React.useState("");
  const [createPrefs, setCreatePrefs] = React.useState<EmploymentPreference[]>([]);
  const [createAvailabilityStatus, setCreateAvailabilityStatus] =
    React.useState<AvailabilityStatus>("UNKNOWN");
  const [createAvailabilityDate, setCreateAvailabilityDate] = React.useState("");
  const [createIsBench, setCreateIsBench] = React.useState(false);
  const [createBenchStartDate, setCreateBenchStartDate] = React.useState("");
  const [createBenchNotes, setCreateBenchNotes] = React.useState("");
  const [creating, setCreating] = React.useState(false);

  const canBrowseShared = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canCreate = Boolean(user?.permissions.includes("candidates:write"));

  const loadRecruiters = React.useCallback(async () => {
    try {
      const response = await fetch("/api/v1/candidates/recruiters", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!response.ok) return;
      const payload = (await response.json()) as {
        data?: Array<{ id: string; fullName: string; email: string }>;
      };
      setRecruiterOptions(
        (payload.data ?? []).map((u) => ({
          value: u.id,
          label: u.fullName,
          description: u.email,
        })),
      );
    } catch {
      // Non-fatal: filter selector simply stays empty
    }
  }, []);

  const loadCandidates = React.useCallback(async (tab: ViewTab, f: FilterState) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (tab === "MY_CANDIDATES") params.set("scope", "MY_CANDIDATES");
      if (tab === "MY_UPLOADS") params.set("scope", "MY_UPLOADS");
      if (tab === "BENCH") params.set("isBench", "true");
      if (f.q.trim()) params.set("q", f.q.trim());
      if (f.skills.trim()) params.set("skills", f.skills.trim());
      if (f.experienceBand) params.set("experienceBand", f.experienceBand);
      if (f.minExperience.trim()) params.set("minExperience", f.minExperience.trim());
      if (f.maxExperience.trim()) params.set("maxExperience", f.maxExperience.trim());
      if (f.employmentPreferences.length > 0) {
        params.set("employmentPreferences", f.employmentPreferences.join(","));
      }
      if (f.availabilityStatus) params.set("availabilityStatus", f.availabilityStatus);
      if (f.suitabilityStatus) params.set("suitabilityStatus", f.suitabilityStatus);
      if (tab !== "MY_CANDIDATES" && f.createdBy) params.set("createdBy", f.createdBy);
      if (tab !== "MY_UPLOADS" && f.uploadedBy) params.set("uploadedBy", f.uploadedBy);

      const qs = params.toString() ? `?${params.toString()}` : "";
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
      void loadRecruiters();
      void loadCandidates(activeTab, EMPTY_FILTERS);
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canBrowseShared, loadRecruiters, loadCandidates]); // eslint-disable-line react-hooks/exhaustive-deps

  function switchTab(nextTab: ViewTab) {
    setActiveTab(nextTab);
    void loadCandidates(nextTab, filters);
  }

  function toggleFilterPref(pref: EmploymentPreference) {
    setFilters((prev) => ({
      ...prev,
      employmentPreferences: prev.employmentPreferences.includes(pref)
        ? prev.employmentPreferences.filter((p) => p !== pref)
        : [...prev.employmentPreferences, pref],
    }));
  }

  function toggleCreatePref(pref: EmploymentPreference) {
    setCreatePrefs((prev) =>
      prev.includes(pref) ? prev.filter((p) => p !== pref) : [...prev, pref],
    );
  }

  async function handleCreate(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const skills = skillsInput
        .split(",")
        .map((s) => s.trim())
        .filter(Boolean);
      const parsedExp = totalExpInput.trim() ? Number(totalExpInput.trim()) : undefined;
      const parsedNotice = noticePeriodInput.trim() ? Number(noticePeriodInput.trim()) : undefined;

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
          ...(parsedExp !== undefined && Number.isFinite(parsedExp)
            ? { totalExperienceYears: parsedExp }
            : {}),
          ...(parsedNotice !== undefined && Number.isFinite(parsedNotice)
            ? { noticePeriodDays: parsedNotice }
            : {}),
          ...(workAuthInput.trim() ? { workAuthorization: workAuthInput.trim() } : {}),
          ...(createPrefs.length > 0 ? { employmentPreferences: createPrefs } : {}),
          availabilityStatus: createAvailabilityStatus,
          ...(createAvailabilityDate ? { availabilityDate: createAvailabilityDate } : {}),
          isBench: createIsBench,
          ...(createIsBench && createBenchStartDate
            ? { benchStartDate: createBenchStartDate }
            : {}),
          ...(createIsBench && createBenchNotes.trim()
            ? { benchNotes: createBenchNotes.trim() }
            : {}),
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
      setTotalExpInput("");
      setNoticePeriodInput("");
      setWorkAuthInput("");
      setCreatePrefs([]);
      setCreateAvailabilityStatus("UNKNOWN");
      setCreateAvailabilityDate("");
      setCreateIsBench(false);
      setCreateBenchStartDate("");
      setCreateBenchNotes("");
      setShowCreate(false);
      await loadCandidates(activeTab, filters);
    } finally {
      setCreating(false);
    }
  }

  const tabs: Array<{ id: ViewTab; label: string }> = [
    { id: "SHARED", label: "Shared Pool" },
    { id: "MY_CANDIDATES", label: "My Candidates" },
    { id: "MY_UPLOADS", label: "My Uploads" },
    { id: "BENCH", label: "Bench Resources" },
  ];

  const activeFilterCount =
    (filters.skills.trim() ? 1 : 0) +
    (filters.experienceBand ? 1 : 0) +
    (filters.minExperience.trim() ? 1 : 0) +
    (filters.maxExperience.trim() ? 1 : 0) +
    filters.employmentPreferences.length +
    (filters.availabilityStatus ? 1 : 0) +
    (filters.suitabilityStatus ? 1 : 0) +
    (filters.createdBy ? 1 : 0) +
    (filters.uploadedBy ? 1 : 0);

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Candidates & Bench Resources"
          description="Shared candidate database with employment preferences, availability, bench tracking, suitability classification, and permanent attribution."
          badge={<Badge variant="outline">{tabs.find((t) => t.id === activeTab)?.label}</Badge>}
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

            {/* Recruiter-wise & Bench View Tabs */}
            <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist">
              {tabs.map((tab) => {
                const isActive = activeTab === tab.id;
                return (
                  <Button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isActive}
                    variant={isActive ? "default" : "outline"}
                    size="sm"
                    onClick={() => switchTab(tab.id)}
                  >
                    {tab.label}
                  </Button>
                );
              })}
            </div>

            {showCreate ? (
              <Card>
                <CardHeader>
                  <CardTitle>Create Candidate</CardTitle>
                  <CardDescription>
                    Employment preferences (C2C/W2/Full-Time/1099) are stored separately from work
                    authorization. Upload PDF or DOCX resumes from the candidate profile.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCreate} className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <Input
                        required
                        placeholder="Full name *"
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
                      <Input
                        type="number"
                        min="0"
                        max="60"
                        step="0.5"
                        placeholder="Total experience (years)"
                        value={totalExpInput}
                        onChange={(e) => setTotalExpInput(e.target.value)}
                        disabled={creating}
                      />
                      <Input
                        type="number"
                        min="0"
                        max="365"
                        placeholder="Notice period (days)"
                        value={noticePeriodInput}
                        onChange={(e) => setNoticePeriodInput(e.target.value)}
                        disabled={creating}
                      />
                      <Input
                        placeholder="Work authorization (e.g., H1B, GC, Citizen)"
                        value={workAuthInput}
                        onChange={(e) => setWorkAuthInput(e.target.value)}
                        disabled={creating}
                      />
                      <select
                        aria-label="Availability status"
                        value={createAvailabilityStatus}
                        onChange={(e) =>
                          setCreateAvailabilityStatus(e.target.value as AvailabilityStatus)
                        }
                        disabled={creating}
                        className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                      >
                        {AVAILABILITY_STATUS_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            Availability: {opt.label}
                          </option>
                        ))}
                      </select>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">Availability Date</label>
                        <Input
                          type="date"
                          value={createAvailabilityDate}
                          onChange={(e) => setCreateAvailabilityDate(e.target.value)}
                          disabled={creating}
                        />
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <span className="text-muted-foreground text-xs font-medium">
                        Employment Preferences:
                      </span>
                      {EMPLOYMENT_PREFERENCE_OPTIONS.map((opt) => (
                        <label key={opt.value} className="inline-flex items-center gap-1.5 text-sm">
                          <input
                            type="checkbox"
                            checked={createPrefs.includes(opt.value)}
                            onChange={() => toggleCreatePref(opt.value)}
                            disabled={creating}
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>

                    <div className="border-border bg-muted/30 space-y-3 rounded-md border p-3">
                      <label className="inline-flex items-center gap-2 text-sm font-medium">
                        <input
                          type="checkbox"
                          checked={createIsBench}
                          onChange={(e) => setCreateIsBench(e.target.checked)}
                          disabled={creating}
                        />
                        Mark as Bench Resource (no duplicate record created)
                      </label>
                      {createIsBench ? (
                        <div className="grid gap-3 sm:grid-cols-2">
                          <div className="space-y-1">
                            <label className="text-muted-foreground text-xs">
                              Bench Start Date
                            </label>
                            <Input
                              type="date"
                              value={createBenchStartDate}
                              onChange={(e) => setCreateBenchStartDate(e.target.value)}
                              disabled={creating}
                            />
                          </div>
                          <div className="space-y-1">
                            <label className="text-muted-foreground text-xs">Bench Notes</label>
                            <Input
                              placeholder="Internal bench readiness or deployment notes"
                              value={createBenchNotes}
                              onChange={(e) => setCreateBenchNotes(e.target.value)}
                              disabled={creating}
                            />
                          </div>
                        </div>
                      ) : null}
                    </div>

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

            {/* Search & Combined Filter Controls */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                void loadCandidates(activeTab, filters);
              }}
              className="space-y-3"
            >
              <div className="flex flex-col gap-2 sm:flex-row">
                <div className="relative flex-1">
                  <Search
                    className="text-muted-foreground absolute left-3 top-2.5 h-4 w-4"
                    aria-hidden="true"
                  />
                  <Input
                    className="pl-9"
                    placeholder="Search by name, email, title, or company..."
                    value={filters.q}
                    onChange={(e) => setFilters((p) => ({ ...p, q: e.target.value }))}
                  />
                </div>
                <Button type="button" variant="outline" onClick={() => setShowFilters((v) => !v)}>
                  <Filter className="h-4 w-4" aria-hidden="true" />
                  Filters{activeFilterCount > 0 ? ` (${activeFilterCount})` : ""}
                </Button>
                <Button type="submit" variant="secondary">
                  Apply
                </Button>
              </div>

              {showFilters ? (
                <Card>
                  <CardContent className="space-y-4 pt-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">
                          Skills (comma separated, AND)
                        </label>
                        <Input
                          placeholder="React, TypeScript, AWS"
                          value={filters.skills}
                          onChange={(e) => setFilters((p) => ({ ...p, skills: e.target.value }))}
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">Experience Band</label>
                        <select
                          aria-label="Experience band filter"
                          value={filters.experienceBand}
                          onChange={(e) =>
                            setFilters((p) => ({ ...p, experienceBand: e.target.value }))
                          }
                          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                        >
                          <option value="">All bands</option>
                          {EXPERIENCE_BAND_DEFINITIONS.map((def) => (
                            <option key={def.code} value={def.code}>
                              {def.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">
                          Min Experience (yrs)
                        </label>
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          step="0.5"
                          placeholder="0"
                          value={filters.minExperience}
                          onChange={(e) =>
                            setFilters((p) => ({ ...p, minExperience: e.target.value }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">
                          Max Experience (yrs)
                        </label>
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          step="0.5"
                          placeholder="30"
                          value={filters.maxExperience}
                          onChange={(e) =>
                            setFilters((p) => ({ ...p, maxExperience: e.target.value }))
                          }
                        />
                      </div>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">Availability Status</label>
                        <select
                          aria-label="Availability filter"
                          value={filters.availabilityStatus}
                          onChange={(e) =>
                            setFilters((p) => ({ ...p, availabilityStatus: e.target.value }))
                          }
                          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                        >
                          <option value="">Any availability</option>
                          {AVAILABILITY_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="space-y-1">
                        <label className="text-muted-foreground text-xs">Resume Suitability</label>
                        <select
                          aria-label="Suitability filter"
                          value={filters.suitabilityStatus}
                          onChange={(e) =>
                            setFilters((p) => ({ ...p, suitabilityStatus: e.target.value }))
                          }
                          className="border-input bg-background h-9 w-full rounded-md border px-3 text-sm"
                        >
                          <option value="">Any suitability</option>
                          {SUITABILITY_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </div>
                      {activeTab !== "MY_CANDIDATES" ? (
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Added by Recruiter
                          </label>
                          <SearchableSelect
                            options={recruiterOptions}
                            value={filters.createdBy}
                            onChange={(val) => setFilters((p) => ({ ...p, createdBy: val }))}
                            placeholder="Any recruiter"
                            searchPlaceholder="Search recruiter..."
                          />
                        </div>
                      ) : null}
                      {activeTab !== "MY_UPLOADS" ? (
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Resume Uploaded by
                          </label>
                          <SearchableSelect
                            options={recruiterOptions}
                            value={filters.uploadedBy}
                            onChange={(val) => setFilters((p) => ({ ...p, uploadedBy: val }))}
                            placeholder="Any uploader"
                            searchPlaceholder="Search uploader..."
                          />
                        </div>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3">
                      <div className="flex flex-wrap items-center gap-4">
                        <span className="text-muted-foreground text-xs font-medium">
                          Employment Preference:
                        </span>
                        {EMPLOYMENT_PREFERENCE_OPTIONS.map((opt) => (
                          <label
                            key={opt.value}
                            className="inline-flex items-center gap-1.5 text-sm"
                          >
                            <input
                              type="checkbox"
                              checked={filters.employmentPreferences.includes(opt.value)}
                              onChange={() => toggleFilterPref(opt.value)}
                            />
                            {opt.label}
                          </label>
                        ))}
                      </div>
                      <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        onClick={() => {
                          setFilters(EMPTY_FILTERS);
                          void loadCandidates(activeTab, EMPTY_FILTERS);
                        }}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Reset Filters
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ) : null}
            </form>

            {loading ? (
              <p className="text-muted-foreground text-sm">Loading candidates...</p>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Users className="h-5 w-5" aria-hidden="true" />}
                title="No matching candidates found"
                description={
                  activeTab === "BENCH"
                    ? "Mark existing candidates as Bench Resources from their profile or create one above."
                    : "Adjust your filters or add a new candidate to build the shared TalentHub pool."
                }
              />
            ) : (
              <Card>
                <CardContent className="pt-5">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-sm">
                      <thead className="text-muted-foreground border-b text-xs">
                        <tr>
                          <th className="py-2 pr-4 font-medium">Candidate</th>
                          <th className="py-2 pr-4 font-medium">Title & Experience</th>
                          <th className="py-2 pr-4 font-medium">Skills</th>
                          <th className="py-2 pr-4 font-medium">Preferences & Availability</th>
                          <th className="py-2 pr-4 font-medium">Resumes & Suitability</th>
                          <th className="py-2 text-right font-medium">Attribution</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y">
                        {items.map((row) => (
                          <tr key={row.id}>
                            <td className="py-3 pr-4">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <Link
                                  href={`/candidates/${row.id}`}
                                  className="text-foreground font-medium hover:underline"
                                >
                                  {row.fullName}
                                </Link>
                                {row.isBench ? <Badge variant="default">Bench</Badge> : null}
                              </div>
                              <p className="text-muted-foreground text-xs">
                                {row.primaryEmail ?? row.phoneE164 ?? "No contact yet"}
                              </p>
                            </td>
                            <td className="py-3 pr-4 text-xs">
                              <div className="text-foreground">{row.currentTitle ?? "—"}</div>
                              {row.totalExperienceYears !== null ? (
                                <div className="mt-1 flex flex-wrap items-center gap-1">
                                  <span className="font-mono">{row.totalExperienceYears} yrs</span>
                                  {row.experienceBand ? (
                                    <Badge variant="outline">
                                      {getExperienceBandLabel(row.experienceBand).split(" (")[0]}
                                    </Badge>
                                  ) : null}
                                </div>
                              ) : null}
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
                            <td className="py-3 pr-4 text-xs">
                              <div className="flex flex-wrap gap-1">
                                {row.employmentPreferences.length > 0 ? (
                                  row.employmentPreferences.map((pref) => (
                                    <Badge key={pref} variant="outline">
                                      {formatEmploymentPreference(pref)}
                                    </Badge>
                                  ))
                                ) : (
                                  <span className="text-muted-foreground">No pref</span>
                                )}
                              </div>
                              <p className="text-muted-foreground mt-1">
                                {formatAvailabilityStatus(row.availabilityStatus)}
                                {row.noticePeriodDays !== null
                                  ? ` · ${row.noticePeriodDays}d notice`
                                  : ""}
                              </p>
                            </td>
                            <td className="py-3 pr-4 text-xs">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono">{row.resumeCount}</span>
                                {row.latestSuitabilityStatus ? (
                                  <StatusBadge
                                    status={suitabilitySemanticStatus(row.latestSuitabilityStatus)}
                                    label={formatSuitabilityStatus(row.latestSuitabilityStatus)}
                                  />
                                ) : (
                                  <span className="text-muted-foreground">No resume</span>
                                )}
                              </div>
                            </td>
                            <td className="text-muted-foreground py-3 text-right text-xs">
                              <div>Added: {row.createdByName ?? "—"}</div>
                              {row.latestUploaderName ? (
                                <div>Upload: {row.latestUploaderName}</div>
                              ) : null}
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
