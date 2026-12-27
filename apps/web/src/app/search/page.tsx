"use client";

import * as React from "react";
import Link from "next/link";
import {
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Database,
  Info,
  Search,
  ShieldAlert,
  Sparkles,
} from "lucide-react";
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
} from "@/modules/candidates/labels";
import type { AvailabilityStatus, EmploymentPreference } from "@/modules/candidates/schemas";
import {
  BOOLEAN_SEARCH_TEMPLATES,
  generateBooleanQuery,
  validateBooleanQuery,
} from "@/modules/matching/boolean-search";
import {
  DEFAULT_MATCHING_WEIGHTS,
  type MatchingWeights,
  type ScoreDimension,
} from "@/modules/matching/scoring";

type SearchTab = "BOOLEAN" | "RESOURCES" | "MATCHER" | "SEMANTIC";

interface SemanticHit {
  candidateId: string;
  resumeVersionId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  locationCity: string | null;
  similarityScore: number;
  modelName: string;
}

interface ResourceItem {
  candidateId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  primaryTechnology: string | null;
  secondaryTechnologies: string[];
  totalExperienceYears: number | null;
  experienceBand: ExperienceBand | null;
  relevantExperienceYears: number | null;
  employmentPreferences: EmploymentPreference[];
  availabilityStatus: AvailabilityStatus;
  availabilityDate: string | null;
  isBench: boolean;
  benchStartDate: string | null;
  locationCity: string | null;
  locationCountry: string | null;
  resumeCount: number;
}

interface RankedMatch {
  candidateId: string;
  fullName: string;
  currentTitle: string | null;
  currentCompany: string | null;
  totalExperienceYears: number | null;
  employmentPreferences: EmploymentPreference[];
  availabilityStatus: AvailabilityStatus;
  isBench: boolean;
  locationCity: string | null;
  locationCountry: string | null;
  latestResumeVersionId: string | null;
  overallScore: number | null;
  evaluabilityCoverage: number;
  confidenceLevel?: "HIGH" | "MEDIUM" | "LOW";
  matchedRequiredSkills: Array<{ skill: string; evidenceType: string }>;
  missingRequiredSkills: string[];
  matchedPreferredSkills: Array<{ skill: string; evidenceType: string }>;
  missingPreferredSkills: string[];
  additionalRelevantSkills: string[];
  dimensions: ScoreDimension[];
  unknownDimensions: string[];
  aiExplanation: {
    summary: string;
    factsObserved: string[];
    inferredNotes: string[];
    unknownsToVerify: string[];
  } | null;
}

const REVIEW_OPTIONS = [
  { value: "RELEVANT", label: "Relevant / Shortlist Candidate" },
  { value: "NEEDS_INFO", label: "Needs Info" },
  { value: "HOLD", label: "Hold" },
  { value: "NOT_A_FIT", label: "Not a Fit" },
] as const;

function splitCsv(raw: string): string[] {
  return raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export default function IntelligentSearchPage() {
  const { user, loading: authLoading } = useAuth();
  const [activeTab, setActiveTab] = React.useState<SearchTab>("BOOLEAN");

  const canSearch = Boolean(
    user &&
    (user.roles.includes("RECRUITER") ||
      user.roles.includes("MANAGER") ||
      user.roles.includes("SUPER_ADMIN")),
  );
  const canReview = Boolean(user?.permissions.includes("candidates:write"));

  // ── Boolean Builder State ─────────────────────────────────────────────────
  const [bTitle, setBTitle] = React.useState("");
  const [bAltTitles, setBAltTitles] = React.useState("");
  const [bRequired, setBRequired] = React.useState("");
  const [bPreferred, setBPreferred] = React.useState("");
  const [bTech, setBTech] = React.useState("");
  const [bExcluded, setBExcluded] = React.useState("");
  const [bLocation, setBLocation] = React.useState("");
  const [bOriginalReq, setBOriginalReq] = React.useState("");
  const [bMinExp, setBMinExp] = React.useState("");
  const [bMaxExp, setBMaxExp] = React.useState("");
  const [bPrefs, setBPrefs] = React.useState<EmploymentPreference[]>([]);
  const [bQueryText, setBQueryText] = React.useState("");
  const [copied, setCopied] = React.useState(false);

  const booleanValidation = React.useMemo(
    () => (bQueryText.trim() ? validateBooleanQuery(bQueryText) : null),
    [bQueryText],
  );

  function applyTemplate(templateId: string) {
    const tpl = BOOLEAN_SEARCH_TEMPLATES.find((t) => t.id === templateId);
    if (!tpl) return;
    setBTitle(tpl.input.jobTitle ?? "");
    setBAltTitles((tpl.input.alternativeTitles ?? []).join(", "));
    setBRequired((tpl.input.requiredSkills ?? []).join(", "));
    setBPreferred((tpl.input.preferredSkills ?? []).join(", "));
    setBTech((tpl.input.technologies ?? []).join(", "));
    setBExcluded((tpl.input.excludedTerms ?? []).join(", "));
    setBLocation(tpl.input.location ?? "");
    setBMinExp(tpl.input.minExperienceYears != null ? String(tpl.input.minExperienceYears) : "");
    setBMaxExp(tpl.input.maxExperienceYears != null ? String(tpl.input.maxExperienceYears) : "");
    setBPrefs((tpl.input.employmentPreferences ?? []) as EmploymentPreference[]);
    const generated = generateBooleanQuery(tpl.input);
    setBQueryText(generated.query);
  }

  function handleGenerateBoolean() {
    const generated = generateBooleanQuery({
      jobTitle: bTitle || undefined,
      alternativeTitles: splitCsv(bAltTitles),
      requiredSkills: splitCsv(bRequired),
      preferredSkills: splitCsv(bPreferred),
      technologies: splitCsv(bTech),
      excludedTerms: splitCsv(bExcluded),
      location: bLocation || undefined,
      minExperienceYears: bMinExp.trim() ? Number(bMinExp) : null,
      maxExperienceYears: bMaxExp.trim() ? Number(bMaxExp) : null,
      employmentPreferences: bPrefs,
      originalRequirement: bOriginalReq || undefined,
    });
    setBQueryText(generated.query);
  }

  async function handleCopyBoolean() {
    if (!bQueryText.trim()) return;
    await navigator.clipboard.writeText(bQueryText).catch(() => undefined);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  }

  // ── Technology Resource Inventory State ───────────────────────────────────
  const [resPrimary, setResPrimary] = React.useState("");
  const [resSecondary, setResSecondary] = React.useState("");
  const [resBoolean, setResBoolean] = React.useState("");
  const [resExpBand, setResExpBand] = React.useState("");
  const [resMinExp, setResMinExp] = React.useState("");
  const [resMaxExp, setResMaxExp] = React.useState("");
  const [resLocation, setResLocation] = React.useState("");
  const [resAvail, setResAvail] = React.useState("");
  const [resPrefs, setResPrefs] = React.useState<EmploymentPreference[]>([]);
  const [resBenchOnly, setResBenchOnly] = React.useState(false);
  const [resSortBy, setResSortBy] = React.useState<"UPDATED" | "EXPERIENCE" | "NAME">("UPDATED");
  const [resItems, setResItems] = React.useState<ResourceItem[]>([]);
  const [resLoading, setResLoading] = React.useState(false);
  const [resError, setResError] = React.useState<string | null>(null);
  const [resWarnings, setResWarnings] = React.useState<string[]>([]);
  const [resSearched, setResSearched] = React.useState(false);

  const runResourceSearch = React.useCallback(
    async (overrideBoolean?: string) => {
      setResLoading(true);
      setResError(null);
      setResSearched(true);
      try {
        const params = new URLSearchParams();
        const boolQ = overrideBoolean !== undefined ? overrideBoolean : resBoolean;
        if (boolQ.trim()) params.set("booleanQuery", boolQ.trim());
        if (resPrimary.trim()) params.set("primaryTech", resPrimary.trim());
        if (resSecondary.trim()) params.set("secondaryTech", resSecondary.trim());
        if (resExpBand) params.set("experienceBand", resExpBand);
        if (resMinExp.trim()) params.set("minExperience", resMinExp.trim());
        if (resMaxExp.trim()) params.set("maxExperience", resMaxExp.trim());
        if (resLocation.trim()) params.set("location", resLocation.trim());
        if (resAvail) params.set("availabilityStatus", resAvail);
        if (resPrefs.length > 0) params.set("employmentPreferences", resPrefs.join(","));
        if (resBenchOnly) params.set("isBench", "true");
        params.set("sortBy", resSortBy);

        const res = await fetch(`/api/v1/resources?${params.toString()}`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (!res.ok) {
          const body = (await res.json().catch(() => null)) as {
            error?: { message?: string };
          } | null;
          setResError(body?.error?.message ?? "Unable to search technology resources.");
          setResItems([]);
          return;
        }
        const payload = (await res.json()) as {
          data?: ResourceItem[];
          meta?: { booleanWarnings?: string[] };
        };
        setResItems(payload.data ?? []);
        setResWarnings(payload.meta?.booleanWarnings ?? []);
      } catch {
        setResError("Network error while searching resources.");
      } finally {
        setResLoading(false);
      }
    },
    [
      resBoolean,
      resPrimary,
      resSecondary,
      resExpBand,
      resMinExp,
      resMaxExp,
      resLocation,
      resAvail,
      resPrefs,
      resBenchOnly,
      resSortBy,
    ],
  );

  // ── Resume-to-JD & Bench Matcher State ────────────────────────────────────
  const [jobOptions, setJobOptions] = React.useState<SelectOption[]>([]);
  const [mJobId, setMJobId] = React.useState("");
  const [mTitle, setMTitle] = React.useState("");
  const [mDescription, setMDescription] = React.useState("");
  const [mReqSkills, setMReqSkills] = React.useState("");
  const [mPrefSkills, setMPrefSkills] = React.useState("");
  const [mMinExp, setMMinExp] = React.useState("");
  const [mMaxExp, setMMaxExp] = React.useState("");
  const [mBenchOnly, setMBenchOnly] = React.useState(false);
  const [mIncludeAi, setMIncludeAi] = React.useState(false);
  const [weights, setWeights] = React.useState<MatchingWeights>({ ...DEFAULT_MATCHING_WEIGHTS });
  const [showWeights, setShowWeights] = React.useState(false);
  const [matches, setMatches] = React.useState<RankedMatch[]>([]);
  const [matchLoading, setMatchLoading] = React.useState(false);
  const [matchError, setMatchError] = React.useState<string | null>(null);
  const [aiNotice, setAiNotice] = React.useState<string | null>(null);
  const [expandedId, setExpandedId] = React.useState<string | null>(null);
  const [reviewDrafts, setReviewDrafts] = React.useState<
    Record<string, { status: string; notes: string }>
  >({});
  const [reviewSavedMsg, setReviewSavedMsg] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (!authLoading && canSearch) {
      void fetch("/api/v1/jobs?status=OPEN&limit=50", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then(async (r) => {
          if (!r.ok) return;
          const json = (await r.json()) as {
            data?: Array<{
              id: string;
              jobCode: string;
              title: string;
              accountName?: string | null;
            }>;
          };
          setJobOptions(
            (json.data ?? []).map((j) => ({
              value: j.id,
              label: `${j.jobCode} · ${j.title}`,
              description: j.accountName ?? undefined,
            })),
          );
        })
        .catch(() => undefined);
    }
  }, [authLoading, canSearch]);

  const weightSum = Object.values(weights).reduce((a, b) => a + b, 0);

  async function handleEvaluateMatches(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setMatchLoading(true);
    setMatchError(null);
    setAiNotice(null);
    setReviewSavedMsg(null);
    try {
      const payload: Record<string, unknown> = {
        benchOnly: mBenchOnly,
        includeAiExplanation: mIncludeAi,
        weights,
        limit: 25,
      };
      if (mJobId) payload.jobId = mJobId;
      if (mTitle.trim()) payload.title = mTitle.trim();
      if (mDescription.trim()) payload.jobDescription = mDescription.trim();
      const reqArr = splitCsv(mReqSkills);
      if (reqArr.length > 0) payload.requiredSkills = reqArr;
      const prefArr = splitCsv(mPrefSkills);
      if (prefArr.length > 0) payload.preferredSkills = prefArr;
      if (mMinExp.trim()) payload.minExperienceYears = Number(mMinExp);
      if (mMaxExp.trim()) payload.maxExperienceYears = Number(mMaxExp);

      const res = await fetch("/api/v1/matching/evaluate", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setMatchError(body?.error?.message ?? "Unable to evaluate candidate matches.");
        setMatches([]);
        return;
      }
      const json = (await res.json()) as {
        data: { matches: RankedMatch[]; aiNotice: string | null };
      };
      setMatches(json.data.matches);
      setAiNotice(json.data.aiNotice);
    } catch {
      setMatchError("Network error while evaluating matches.");
    } finally {
      setMatchLoading(false);
    }
  }

  async function handleSaveReview(match: RankedMatch) {
    const draft = reviewDrafts[match.candidateId] ?? { status: "RELEVANT", notes: "" };
    setReviewSavedMsg(null);
    setMatchError(null);
    const res = await fetch("/api/v1/matching/reviews", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jobId: mJobId || null,
        candidateId: match.candidateId,
        resumeVersionId: match.latestResumeVersionId,
        overallScore: match.overallScore,
        evaluabilityCoverage: match.evaluabilityCoverage,
        scoringWeights: weights,
        scoreBreakdown: { dimensions: match.dimensions },
        reviewStatus: draft.status,
        reviewerNotes: draft.notes.trim() || null,
        explanationSource: match.aiExplanation ? "AI_ASSISTED" : "DETERMINISTIC",
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setMatchError(body?.error?.message ?? "Failed to save match review.");
      return;
    }
    setReviewSavedMsg(`Saved human review for ${match.fullName}.`);
  }

  // ── Semantic Search State (Phase 6 preserved) ─────────────────────────────
  const [semQuery, setSemQuery] = React.useState("");
  const [semHits, setSemHits] = React.useState<SemanticHit[]>([]);
  const [semModel, setSemModel] = React.useState<string | null>(null);
  const [semLoading, setSemLoading] = React.useState(false);
  const [semSearched, setSemSearched] = React.useState(false);
  const [semError, setSemError] = React.useState<string | null>(null);

  async function handleSemanticSearch(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (semQuery.trim().length < 3) return;
    setSemLoading(true);
    setSemSearched(true);
    setSemError(null);
    try {
      const res = await fetch(`/api/v1/search/semantic?q=${encodeURIComponent(semQuery.trim())}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setSemError(body?.error?.message ?? "Semantic search is currently unavailable.");
        setSemHits([]);
        return;
      }
      const payload = (await res.json()) as {
        data?: SemanticHit[];
        meta?: { model?: string };
      };
      setSemHits(payload.data ?? []);
      setSemModel(payload.meta?.model ?? null);
    } catch {
      setSemError("Network error during semantic search.");
    } finally {
      setSemLoading(false);
    }
  }

  const tabs: Array<{ id: SearchTab; label: string }> = [
    { id: "BOOLEAN", label: "Boolean Builder" },
    { id: "RESOURCES", label: "Resource Inventory" },
    { id: "MATCHER", label: "JD & Bench Matcher" },
    { id: "SEMANTIC", label: "Semantic Vector Search" },
  ];

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Intelligent Search & Resource Matching"
          description="Boolean query builder, technology resource inventory, explainable deterministic matching, bench ranking, and pgvector semantic search."
          badge={<Badge variant="outline">Phase C</Badge>}
        />

        <div className="border-primary/25 bg-muted/40 text-muted-foreground flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Assistive matching only — scores are calculated deterministically with normalized
            weights (missing data marked Unknown, never assumed negative) and always require human
            recruiter review. No automatic rejections or hiring decisions occur.
          </span>
        </div>

        {!authLoading && !canSearch ? (
          <EmptyState
            icon={<ShieldAlert className="h-5 w-5" aria-hidden="true" />}
            title="Restricted Access"
            description="Only authorized Recruiters, Managers, and Super Admins can search the unrestricted candidate pool and technology resource inventory."
          />
        ) : (
          <>
            <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist">
              {tabs.map((tab) => (
                <Button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activeTab === tab.id}
                  variant={activeTab === tab.id ? "default" : "outline"}
                  size="sm"
                  onClick={() => setActiveTab(tab.id)}
                >
                  {tab.label}
                </Button>
              ))}
            </div>

            {/* ── TAB 1: BOOLEAN BUILDER ───────────────────────────────────────── */}
            {activeTab === "BOOLEAN" ? (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Reusable Search Templates</CardTitle>
                    <CardDescription>
                      Load a starting template and customize freely.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="flex flex-wrap gap-2">
                    {BOOLEAN_SEARCH_TEMPLATES.map((tpl) => (
                      <Button
                        key={tpl.id}
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={() => applyTemplate(tpl.id)}
                      >
                        {tpl.name}
                      </Button>
                    ))}
                  </CardContent>
                </Card>

                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">Boolean Query Builder</CardTitle>
                    <CardDescription>
                      Generates editable AND / OR / NOT queries with exact phrase quoting. Never
                      executes raw SQL or shell expressions.
                    </CardDescription>
                  </CardHeader>
                  <CardContent className="space-y-4">
                    <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                      <Input
                        placeholder="Primary job title (e.g., Data Engineer)"
                        value={bTitle}
                        onChange={(e) => setBTitle(e.target.value)}
                      />
                      <Input
                        placeholder="Alternative titles (comma separated)"
                        value={bAltTitles}
                        onChange={(e) => setBAltTitles(e.target.value)}
                      />
                      <Input
                        placeholder="Required skills (comma separated)"
                        value={bRequired}
                        onChange={(e) => setBRequired(e.target.value)}
                      />
                      <Input
                        placeholder="Preferred skills (optional — kept out of AND filters)"
                        value={bPreferred}
                        onChange={(e) => setBPreferred(e.target.value)}
                      />
                      <Input
                        placeholder="Technologies / tools (OR group)"
                        value={bTech}
                        onChange={(e) => setBTech(e.target.value)}
                      />
                      <Input
                        placeholder="Excluded terms (NOT)"
                        value={bExcluded}
                        onChange={(e) => setBExcluded(e.target.value)}
                      />
                      <Input
                        placeholder="Location (optional)"
                        value={bLocation}
                        onChange={(e) => setBLocation(e.target.value)}
                      />
                      <Input
                        type="number"
                        min="0"
                        max="60"
                        placeholder="Min exp (yrs)"
                        value={bMinExp}
                        onChange={(e) => setBMinExp(e.target.value)}
                      />
                      <Input
                        type="number"
                        min="0"
                        max="60"
                        placeholder="Max exp (yrs)"
                        value={bMaxExp}
                        onChange={(e) => setBMaxExp(e.target.value)}
                      />
                    </div>

                    <div className="flex flex-wrap items-center gap-4">
                      <span className="text-muted-foreground text-xs font-medium">
                        Employment Preferences:
                      </span>
                      {EMPLOYMENT_PREFERENCE_OPTIONS.map((opt) => (
                        <label key={opt.value} className="inline-flex items-center gap-1.5 text-sm">
                          <input
                            type="checkbox"
                            checked={bPrefs.includes(opt.value)}
                            onChange={() =>
                              setBPrefs((prev) =>
                                prev.includes(opt.value)
                                  ? prev.filter((p) => p !== opt.value)
                                  : [...prev, opt.value],
                              )
                            }
                          />
                          {opt.label}
                        </label>
                      ))}
                    </div>

                    <textarea
                      rows={2}
                      placeholder="Original job requirement (preserved for reference)..."
                      value={bOriginalReq}
                      onChange={(e) => setBOriginalReq(e.target.value)}
                      className="border-input bg-background w-full rounded-md border px-3 py-2 text-xs"
                    />

                    <Button type="button" onClick={handleGenerateBoolean}>
                      Generate Boolean Query
                    </Button>

                    <div className="space-y-2 border-t pt-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <label className="text-sm font-medium">Editable Boolean Query</label>
                        <div className="flex gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={!bQueryText.trim()}
                            onClick={() => void handleCopyBoolean()}
                          >
                            {copied ? (
                              <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            ) : (
                              <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                            )}
                            {copied ? "Copied" : "Copy"}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            disabled={!bQueryText.trim() || booleanValidation?.valid === false}
                            onClick={() => {
                              setResBoolean(bQueryText);
                              setResLocation(bLocation);
                              setResMinExp(bMinExp);
                              setResMaxExp(bMaxExp);
                              setResPrefs(bPrefs);
                              setActiveTab("RESOURCES");
                              void runResourceSearch(bQueryText);
                            }}
                          >
                            <Search className="h-3.5 w-3.5" aria-hidden="true" />
                            Run Resource Search
                          </Button>
                        </div>
                      </div>
                      <textarea
                        rows={4}
                        aria-label="Editable Boolean query"
                        placeholder={
                          '("Data Engineer" OR "ETL Developer")\nAND (Python OR PySpark)\nAND (Snowflake OR Databricks)'
                        }
                        value={bQueryText}
                        onChange={(e) => setBQueryText(e.target.value)}
                        className="border-input bg-background w-full rounded-md border px-3 py-2 font-mono text-xs"
                      />
                      {booleanValidation ? (
                        booleanValidation.valid ? (
                          <div className="text-xs text-emerald-700 dark:text-emerald-400">
                            Valid Boolean syntax ({booleanValidation.tokens.length} tokens).
                            {booleanValidation.warnings.length > 0 ? (
                              <ul className="text-muted-foreground mt-1 list-disc pl-4">
                                {booleanValidation.warnings.map((w, idx) => (
                                  <li key={idx}>{w}</li>
                                ))}
                              </ul>
                            ) : null}
                          </div>
                        ) : (
                          <ul className="text-destructive list-disc pl-4 text-xs" role="alert">
                            {booleanValidation.errors.map((errMsg, idx) => (
                              <li key={idx}>{errMsg}</li>
                            ))}
                          </ul>
                        )
                      ) : null}
                    </div>
                  </CardContent>
                </Card>
              </div>
            ) : null}

            {/* ── TAB 2: TECHNOLOGY RESOURCE INVENTORY ─────────────────────────── */}
            {activeTab === "RESOURCES" ? (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="flex items-center gap-2 text-base">
                      <Database className="h-4 w-4" aria-hidden="true" />
                      Technology Resource Inventory
                    </CardTitle>
                    <CardDescription>
                      Logical view over the centralized candidate pool (zero duplicate records).
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form
                      onSubmit={(e) => {
                        e.preventDefault();
                        void runResourceSearch();
                      }}
                      className="space-y-3"
                    >
                      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                        <Input
                          placeholder="Primary technology (e.g., Python)"
                          value={resPrimary}
                          onChange={(e) => setResPrimary(e.target.value)}
                        />
                        <Input
                          placeholder="Secondary techs (comma separated)"
                          value={resSecondary}
                          onChange={(e) => setResSecondary(e.target.value)}
                        />
                        <Input
                          placeholder="Location (city or country)"
                          value={resLocation}
                          onChange={(e) => setResLocation(e.target.value)}
                        />
                        <select
                          aria-label="Resource experience band"
                          value={resExpBand}
                          onChange={(e) => setResExpBand(e.target.value)}
                          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                        >
                          <option value="">All experience bands</option>
                          {EXPERIENCE_BAND_DEFINITIONS.map((def) => (
                            <option key={def.code} value={def.code}>
                              {def.label}
                            </option>
                          ))}
                        </select>
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          step="0.5"
                          placeholder="Min exp (yrs)"
                          value={resMinExp}
                          onChange={(e) => setResMinExp(e.target.value)}
                        />
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          step="0.5"
                          placeholder="Max exp (yrs)"
                          value={resMaxExp}
                          onChange={(e) => setResMaxExp(e.target.value)}
                        />
                        <select
                          aria-label="Resource availability status"
                          value={resAvail}
                          onChange={(e) => setResAvail(e.target.value)}
                          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                        >
                          <option value="">Any availability</option>
                          {AVAILABILITY_STATUS_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                        <select
                          aria-label="Sort resources by"
                          value={resSortBy}
                          onChange={(e) =>
                            setResSortBy(e.target.value as "UPDATED" | "EXPERIENCE" | "NAME")
                          }
                          className="border-input bg-background h-9 rounded-md border px-3 text-sm"
                        >
                          <option value="UPDATED">Sort: Recently updated</option>
                          <option value="EXPERIENCE">Sort: Most experienced</option>
                          <option value="NAME">Sort: Name (A–Z)</option>
                        </select>
                      </div>

                      <textarea
                        rows={2}
                        placeholder="Optional Boolean query (from builder or typed directly)..."
                        value={resBoolean}
                        onChange={(e) => setResBoolean(e.target.value)}
                        className="border-input bg-background w-full rounded-md border px-3 py-2 font-mono text-xs"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4">
                          {EMPLOYMENT_PREFERENCE_OPTIONS.map((opt) => (
                            <label
                              key={opt.value}
                              className="inline-flex items-center gap-1.5 text-sm"
                            >
                              <input
                                type="checkbox"
                                checked={resPrefs.includes(opt.value)}
                                onChange={() =>
                                  setResPrefs((prev) =>
                                    prev.includes(opt.value)
                                      ? prev.filter((p) => p !== opt.value)
                                      : [...prev, opt.value],
                                  )
                                }
                              />
                              {opt.label}
                            </label>
                          ))}
                          <label className="inline-flex items-center gap-1.5 text-sm font-medium">
                            <input
                              type="checkbox"
                              checked={resBenchOnly}
                              onChange={(e) => setResBenchOnly(e.target.checked)}
                            />
                            Bench Only
                          </label>
                        </div>
                        <Button type="submit" disabled={resLoading}>
                          {resLoading ? "Searching..." : "Search Inventory"}
                        </Button>
                      </div>
                    </form>
                  </CardContent>
                </Card>

                {resError ? (
                  <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
                  >
                    {resError}
                  </div>
                ) : null}
                {resWarnings.length > 0 ? (
                  <div className="text-muted-foreground rounded-md border px-4 py-2 text-xs">
                    {resWarnings.join(" · ")}
                  </div>
                ) : null}

                {!resSearched ? (
                  <EmptyState
                    icon={<Database className="h-5 w-5" aria-hidden="true" />}
                    title="Search technology resources"
                    description="Filter candidates by primary/secondary technologies, Boolean query, experience, availability, preferences, or bench status."
                  />
                ) : resItems.length === 0 && !resLoading && !resError ? (
                  <EmptyState
                    icon={<Search className="h-5 w-5" aria-hidden="true" />}
                    title="No matching resources found"
                    description="Try broadening your technology stack, Boolean terms, or experience range."
                  />
                ) : (
                  <Card>
                    <CardContent className="pt-5">
                      <div className="overflow-x-auto">
                        <table className="w-full text-left text-sm">
                          <thead className="text-muted-foreground border-b text-xs">
                            <tr>
                              <th className="py-2 pr-4 font-medium">Resource</th>
                              <th className="py-2 pr-4 font-medium">Primary & Secondary Tech</th>
                              <th className="py-2 pr-4 font-medium">Experience</th>
                              <th className="py-2 pr-4 font-medium">Preferences & Availability</th>
                              <th className="py-2 text-right font-medium">Location</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y">
                            {resItems.map((item) => (
                              <tr key={item.candidateId}>
                                <td className="py-3 pr-4">
                                  <div className="flex flex-wrap items-center gap-1.5">
                                    <Link
                                      href={`/candidates/${item.candidateId}`}
                                      className="font-medium hover:underline"
                                    >
                                      {item.fullName}
                                    </Link>
                                    {item.isBench ? <Badge variant="default">Bench</Badge> : null}
                                  </div>
                                  <p className="text-muted-foreground text-xs">
                                    {item.currentTitle ?? "—"} · {item.resumeCount} resume(s)
                                  </p>
                                </td>
                                <td className="py-3 pr-4 text-xs">
                                  <div className="flex flex-wrap gap-1">
                                    {item.primaryTechnology ? (
                                      <Badge variant="default">{item.primaryTechnology}</Badge>
                                    ) : null}
                                    {item.secondaryTechnologies.slice(0, 4).map((t) => (
                                      <Badge key={t} variant="secondary">
                                        {t}
                                      </Badge>
                                    ))}
                                  </div>
                                </td>
                                <td className="py-3 pr-4 text-xs">
                                  <div>
                                    {item.totalExperienceYears !== null
                                      ? `${item.totalExperienceYears} yrs total`
                                      : "Unknown"}
                                  </div>
                                  {item.relevantExperienceYears !== null ? (
                                    <div className="text-muted-foreground">
                                      {item.relevantExperienceYears} yrs primary
                                    </div>
                                  ) : null}
                                  {item.experienceBand ? (
                                    <Badge variant="outline" className="mt-1">
                                      {getExperienceBandLabel(item.experienceBand).split(" (")[0]}
                                    </Badge>
                                  ) : null}
                                </td>
                                <td className="py-3 pr-4 text-xs">
                                  <div className="flex flex-wrap gap-1">
                                    {item.employmentPreferences.map((pref) => (
                                      <Badge key={pref} variant="outline">
                                        {formatEmploymentPreference(pref)}
                                      </Badge>
                                    ))}
                                  </div>
                                  <p className="text-muted-foreground mt-1">
                                    {formatAvailabilityStatus(item.availabilityStatus)}
                                  </p>
                                </td>
                                <td className="text-muted-foreground py-3 text-right text-xs">
                                  {[item.locationCity, item.locationCountry]
                                    .filter(Boolean)
                                    .join(", ") || "—"}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </CardContent>
                  </Card>
                )}
              </div>
            ) : null}

            {/* ── TAB 3: RESUME-TO-JD & BENCH MATCHER ──────────────────────────── */}
            {activeTab === "MATCHER" ? (
              <div className="space-y-4">
                <Card>
                  <CardHeader>
                    <CardTitle className="text-base">
                      Explainable Resume-to-JD & Bench Matcher
                    </CardTitle>
                    <CardDescription>
                      Select an active job order or enter a job requirement. Weights normalize
                      automatically over applicable & evaluable dimensions.
                    </CardDescription>
                  </CardHeader>
                  <CardContent>
                    <form onSubmit={handleEvaluateMatches} className="space-y-4">
                      <div className="grid gap-3 sm:grid-cols-2">
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Active Job Order (optional)
                          </label>
                          <SearchableSelect
                            options={jobOptions}
                            value={mJobId}
                            onChange={setMJobId}
                            placeholder="Select an open job or use ad-hoc JD below..."
                            searchPlaceholder="Search jobs..."
                          />
                        </div>
                        <div className="space-y-1">
                          <label className="text-muted-foreground text-xs">
                            Job Title (override or ad-hoc)
                          </label>
                          <Input
                            placeholder="e.g., Senior Data Engineer"
                            value={mTitle}
                            onChange={(e) => setMTitle(e.target.value)}
                          />
                        </div>
                        <Input
                          placeholder="Required skills (comma separated)"
                          value={mReqSkills}
                          onChange={(e) => setMReqSkills(e.target.value)}
                        />
                        <Input
                          placeholder="Preferred skills (comma separated)"
                          value={mPrefSkills}
                          onChange={(e) => setMPrefSkills(e.target.value)}
                        />
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          placeholder="Min experience (yrs)"
                          value={mMinExp}
                          onChange={(e) => setMMinExp(e.target.value)}
                        />
                        <Input
                          type="number"
                          min="0"
                          max="60"
                          placeholder="Max experience (yrs)"
                          value={mMaxExp}
                          onChange={(e) => setMMaxExp(e.target.value)}
                        />
                      </div>

                      <textarea
                        rows={3}
                        placeholder="Paste job description or requirements (optional when selecting a job)..."
                        value={mDescription}
                        onChange={(e) => setMDescription(e.target.value)}
                        className="border-input bg-background w-full rounded-md border px-3 py-2 text-xs"
                      />

                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div className="flex flex-wrap items-center gap-4">
                          <label className="inline-flex items-center gap-2 text-sm font-medium">
                            <input
                              type="checkbox"
                              checked={mBenchOnly}
                              onChange={(e) => setMBenchOnly(e.target.checked)}
                            />
                            Bench Candidates Only
                          </label>
                          <label className="inline-flex items-center gap-2 text-sm">
                            <input
                              type="checkbox"
                              checked={mIncludeAi}
                              onChange={(e) => setMIncludeAi(e.target.checked)}
                            />
                            Include Optional AI Narrative (PII-minimized)
                          </label>
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            onClick={() => setShowWeights((v) => !v)}
                          >
                            Scoring Weights ({Math.round(weightSum * 100)}%)
                          </Button>
                        </div>
                        <Button type="submit" disabled={matchLoading}>
                          <Sparkles className="h-4 w-4" aria-hidden="true" />
                          {matchLoading ? "Evaluating..." : "Evaluate Matches"}
                        </Button>
                      </div>

                      {showWeights ? (
                        <div className="border-border bg-muted/20 grid gap-3 rounded-md border p-3 sm:grid-cols-2 lg:grid-cols-4">
                          {(
                            [
                              ["requiredSkills", "Required Skills"],
                              ["preferredSkills", "Preferred Skills"],
                              ["relevantExperience", "Relevant Experience"],
                              ["titleRelevance", "Title Relevance"],
                              ["employmentPreference", "Employment Pref"],
                              ["availability", "Availability"],
                              ["location", "Location (if relevant)"],
                            ] as Array<[keyof MatchingWeights, string]>
                          ).map(([key, label]) => (
                            <div key={key} className="space-y-1">
                              <label className="text-muted-foreground text-xs">
                                {label} ({Math.round(weights[key] * 100)}%)
                              </label>
                              <Input
                                type="number"
                                min="0"
                                max="1"
                                step="0.05"
                                value={weights[key]}
                                onChange={(e) =>
                                  setWeights((prev) => ({
                                    ...prev,
                                    [key]: Math.max(0, Math.min(1, Number(e.target.value) || 0)),
                                  }))
                                }
                              />
                            </div>
                          ))}
                        </div>
                      ) : null}
                    </form>
                  </CardContent>
                </Card>

                {matchError ? (
                  <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
                  >
                    {matchError}
                  </div>
                ) : null}
                {aiNotice ? (
                  <div className="text-muted-foreground rounded-md border px-4 py-2 text-xs">
                    {aiNotice}
                  </div>
                ) : null}
                {reviewSavedMsg ? (
                  <div className="bg-status-success text-status-success-foreground rounded-md border px-4 py-2 text-xs">
                    {reviewSavedMsg}
                  </div>
                ) : null}

                {matches.length > 0 ? (
                  <div className="space-y-3">
                    {matches.map((m) => {
                      const isExpanded = expandedId === m.candidateId;
                      const draft = reviewDrafts[m.candidateId] ?? {
                        status: "RELEVANT",
                        notes: "",
                      };
                      return (
                        <Card key={m.candidateId}>
                          <CardHeader className="pb-3">
                            <div className="flex flex-col justify-between gap-2 sm:flex-row sm:items-center">
                              <div>
                                <div className="flex flex-wrap items-center gap-2">
                                  <Link
                                    href={`/candidates/${m.candidateId}`}
                                    className="text-base font-semibold hover:underline"
                                  >
                                    {m.fullName}
                                  </Link>
                                  {m.isBench ? <Badge variant="default">Bench</Badge> : null}
                                  <Badge variant="outline">
                                    {formatAvailabilityStatus(m.availabilityStatus)}
                                  </Badge>
                                  {m.evaluabilityCoverage < 50 ? (
                                    <Badge
                                      variant="outline"
                                      className="border-amber-500/50 bg-amber-50 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300"
                                    >
                                      Low Evidence — Verify Manually
                                    </Badge>
                                  ) : null}
                                </div>
                                <CardDescription className="text-xs">
                                  {m.currentTitle ?? "Title unknown"}
                                  {m.totalExperienceYears !== null
                                    ? ` · ${m.totalExperienceYears} yrs`
                                    : " · Exp unknown"}
                                  {m.employmentPreferences.length > 0
                                    ? ` · ${m.employmentPreferences.map(formatEmploymentPreference).join("/")}`
                                    : ""}
                                </CardDescription>
                              </div>
                              <div className="flex items-center gap-2">
                                <div className="text-right">
                                  <div className="font-mono text-lg font-bold">
                                    {m.overallScore !== null ? `${m.overallScore}%` : "N/A"}
                                  </div>
                                  <div className="text-muted-foreground text-[11px]">
                                    {m.evaluabilityCoverage}% data coverage
                                  </div>
                                </div>
                                <Button
                                  type="button"
                                  variant="outline"
                                  size="sm"
                                  onClick={() => setExpandedId(isExpanded ? null : m.candidateId)}
                                >
                                  {isExpanded ? (
                                    <ChevronUp className="h-4 w-4" aria-hidden="true" />
                                  ) : (
                                    <ChevronDown className="h-4 w-4" aria-hidden="true" />
                                  )}
                                  Breakdown
                                </Button>
                              </div>
                            </div>
                          </CardHeader>

                          <CardContent className="space-y-3 pt-0 text-xs">
                            <div className="flex flex-wrap gap-1">
                              {m.matchedRequiredSkills.map((s) => (
                                <Badge key={`req-${s.skill}`} variant="secondary">
                                  ✓ {s.skill}
                                </Badge>
                              ))}
                              {m.missingRequiredSkills.map((s) => (
                                <Badge key={`miss-${s}`} variant="outline">
                                  Missing: {s}
                                </Badge>
                              ))}
                              {m.matchedPreferredSkills.map((s) => (
                                <Badge key={`pref-${s.skill}`} variant="outline">
                                  + {s.skill}
                                </Badge>
                              ))}
                            </div>

                            {isExpanded ? (
                              <div className="space-y-3 border-t pt-3">
                                <div className="overflow-x-auto">
                                  <table className="w-full text-left text-xs">
                                    <thead className="text-muted-foreground border-b">
                                      <tr>
                                        <th className="py-1.5 pr-3">Dimension</th>
                                        <th className="py-1.5 pr-3">Status</th>
                                        <th className="py-1.5 pr-3">Score</th>
                                        <th className="py-1.5 pr-3">Eff. Weight</th>
                                        <th className="py-1.5">Explanation & Evidence</th>
                                      </tr>
                                    </thead>
                                    <tbody className="divide-y">
                                      {m.dimensions.map((d) => (
                                        <tr key={d.key}>
                                          <td className="py-1.5 pr-3 font-medium">{d.label}</td>
                                          <td className="py-1.5 pr-3">
                                            <StatusBadge
                                              status={
                                                d.status === "EVALUATED"
                                                  ? "READY"
                                                  : d.status === "UNKNOWN"
                                                    ? "PENDING"
                                                    : "DRAFT"
                                              }
                                              label={d.status}
                                            />
                                          </td>
                                          <td className="py-1.5 pr-3 font-mono">
                                            {d.rawScore !== null ? `${d.rawScore}%` : "—"}
                                          </td>
                                          <td className="py-1.5 pr-3 font-mono">
                                            {d.effectiveWeight > 0
                                              ? `${(d.effectiveWeight * 100).toFixed(1)}%`
                                              : "0%"}
                                          </td>
                                          <td className="text-muted-foreground py-1.5">
                                            {d.explanation}{" "}
                                            <span className="font-mono text-[10px]">
                                              [{d.evidenceType}]
                                            </span>
                                          </td>
                                        </tr>
                                      ))}
                                    </tbody>
                                  </table>
                                </div>

                                {m.aiExplanation ? (
                                  <div className="border-primary/25 bg-muted/30 space-y-1 rounded-md border p-3">
                                    <p className="font-medium">
                                      Optional AI Narrative (requires human review)
                                    </p>
                                    <p className="text-muted-foreground">
                                      {m.aiExplanation.summary}
                                    </p>
                                  </div>
                                ) : null}

                                {canReview ? (
                                  <div className="border-border bg-muted/20 flex flex-col gap-2 rounded-md border p-3 sm:flex-row sm:items-center">
                                    <select
                                      aria-label={`Review status for ${m.fullName}`}
                                      value={draft.status}
                                      onChange={(e) =>
                                        setReviewDrafts((prev) => ({
                                          ...prev,
                                          [m.candidateId]: { ...draft, status: e.target.value },
                                        }))
                                      }
                                      className="border-input bg-background h-8 rounded-md border px-2 text-xs"
                                    >
                                      {REVIEW_OPTIONS.map((opt) => (
                                        <option key={opt.value} value={opt.value}>
                                          {opt.label}
                                        </option>
                                      ))}
                                    </select>
                                    <Input
                                      className="h-8 flex-1 text-xs"
                                      placeholder="Optional recruiter review notes..."
                                      value={draft.notes}
                                      onChange={(e) =>
                                        setReviewDrafts((prev) => ({
                                          ...prev,
                                          [m.candidateId]: { ...draft, notes: e.target.value },
                                        }))
                                      }
                                    />
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      onClick={() => void handleSaveReview(m)}
                                    >
                                      Save Review
                                    </Button>
                                  </div>
                                ) : null}
                              </div>
                            ) : null}
                          </CardContent>
                        </Card>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ) : null}

            {/* ── TAB 4: SEMANTIC VECTOR SEARCH (Phase 6 preserved) ────────────── */}
            {activeTab === "SEMANTIC" ? (
              <div className="space-y-4">
                <form onSubmit={handleSemanticSearch} className="flex gap-2">
                  <div className="relative max-w-2xl flex-1">
                    <Search
                      className="text-muted-foreground absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2"
                      aria-hidden="true"
                    />
                    <Input
                      required
                      minLength={3}
                      className="pl-9"
                      placeholder="Describe skills, experience, or role (e.g., Cloud SQL PostgreSQL architect with FastAPI)"
                      value={semQuery}
                      onChange={(e) => setSemQuery(e.target.value)}
                    />
                  </div>
                  <Button type="submit" disabled={semLoading}>
                    {semLoading ? "Searching..." : "Search"}
                  </Button>
                </form>

                {semError ? (
                  <div
                    role="alert"
                    className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
                  >
                    {semError}
                  </div>
                ) : null}

                {!semSearched ? (
                  <EmptyState
                    icon={<Search className="h-6 w-6" aria-hidden="true" />}
                    title="Search candidates semantically"
                    description="Enter at least 3 characters to query candidate resume pgvector embeddings."
                  />
                ) : semHits.length === 0 && !semError ? (
                  <EmptyState
                    icon={<Search className="h-6 w-6" aria-hidden="true" />}
                    title="No matching embeddings yet"
                    description="Once resume parsing and embeddings are enabled for asia-south1, matches appear here."
                  />
                ) : semHits.length > 0 ? (
                  <div className="space-y-3">
                    {semModel ? (
                      <p className="text-muted-foreground text-xs">
                        Embedding model: <span className="font-mono">{semModel}</span>
                      </p>
                    ) : null}
                    {semHits.map((hit) => (
                      <Link
                        key={hit.resumeVersionId}
                        href={`/candidates/${hit.candidateId}`}
                        className="block"
                      >
                        <Card className="hover:border-primary/40 transition-colors">
                          <CardHeader className="flex flex-row items-center justify-between gap-2 pb-2">
                            <div>
                              <CardTitle className="text-base">{hit.fullName}</CardTitle>
                              <CardDescription className="text-xs">
                                {[hit.currentTitle, hit.currentCompany, hit.locationCity]
                                  .filter(Boolean)
                                  .join(" · ") || "Candidate"}
                              </CardDescription>
                            </div>
                            <Badge variant="secondary" className="font-mono">
                              {(hit.similarityScore * 100).toFixed(1)}% match
                            </Badge>
                          </CardHeader>
                        </Card>
                      </Link>
                    ))}
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </div>
    </AppShell>
  );
}
