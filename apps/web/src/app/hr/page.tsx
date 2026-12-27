"use client";

import * as React from "react";
import { Plus, ShieldAlert, UserCheck } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { SearchableSelect, type SelectOption } from "@/components/shared/searchable-select";
import { StatusBadge } from "@/components/shared/status-badge";
import { HrFinanceWidget } from "@/components/finance/hr-finance-widget";
import { TimesheetSummaryWidget } from "@/components/timesheets/timesheet-summary-widget";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface OfferRow {
  id: string;
  submissionId: string;
  candidateName: string | null;
  jobCode: string | null;
  jobTitle: string | null;
  currency: string;
  baseCompensation: string | null;
  startDate: string | null;
  status: string;
}

interface OnboardingRow {
  id: string;
  offerId: string;
  candidateName: string | null;
  employeeCode: string | null;
  hrOwnerName: string | null;
  status: string;
  joinedAt: string | null;
  checklist: Array<{ item: string; completed: boolean }>;
}

export default function HrPage() {
  const { user, loading: authLoading } = useAuth();
  const [offers, setOffers] = React.useState<OfferRow[]>([]);
  const [onboarding, setOnboarding] = React.useState<OnboardingRow[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [showCreateOffer, setShowCreateOffer] = React.useState(false);

  const [submissionId, setSubmissionId] = React.useState("");
  const [currency, setCurrency] = React.useState("INR");
  const [baseComp, setBaseComp] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [submissionOptions, setSubmissionOptions] = React.useState<SelectOption[]>([]);

  const canAccess = Boolean(
    user && (user.roles.includes("HR") || user.roles.includes("SUPER_ADMIN")),
  );

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [offersRes, onbRes] = await Promise.all([
        fetch("/api/v1/offers", { credentials: "same-origin", cache: "no-store" }),
        fetch("/api/v1/onboarding", { credentials: "same-origin", cache: "no-store" }),
      ]);
      if (!offersRes.ok || !onbRes.ok) {
        setError("Unable to load HR workforce records.");
        return;
      }
      setOffers(((await offersRes.json()) as { data?: OfferRow[] }).data ?? []);
      setOnboarding(((await onbRes.json()) as { data?: OnboardingRow[] }).data ?? []);

      const subOptRes = await fetch("/api/v1/offers/submission-options", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (subOptRes.ok) {
        const payload = (await subOptRes.json()) as {
          data?: Array<{
            id: string;
            candidateName: string;
            jobCode: string;
            jobTitle: string;
            stageCode: string;
          }>;
        };
        setSubmissionOptions(
          (payload.data ?? []).map((s) => ({
            value: s.id,
            label: `${s.candidateName} — ${s.jobTitle}`,
            description: `${s.jobCode} · Stage: ${s.stageCode}`,
          })),
        );
      }
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (!authLoading && canAccess) {
      void loadAll();
    } else if (!authLoading) {
      setLoading(false);
    }
  }, [authLoading, canAccess, loadAll]);

  async function handleCreateOffer(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const res = await fetch("/api/v1/offers", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        submissionId: submissionId.trim(),
        currency: currency.trim().toUpperCase(),
        ...(baseComp.trim() ? { baseCompensation: Number(baseComp) } : {}),
        ...(startDate ? { startDate } : {}),
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to create offer.");
      return;
    }
    setSubmissionId("");
    setBaseComp("");
    setStartDate("");
    setShowCreateOffer(false);
    await loadAll();
  }

  async function handleOfferStatus(offerId: string, status: string) {
    const res = await fetch(`/api/v1/offers/${offerId}`, {
      method: "PATCH",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ status }),
    });
    if (res.ok) {
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to update offer.");
    }
  }

  async function handleStartOnboarding(offerId: string) {
    const res = await fetch("/api/v1/onboarding", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ offerId }),
    });
    if (res.ok) {
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to start onboarding.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="HR & Onboarding"
          description="Offers, compensation records, and employee onboarding checklists."
          actions={
            canAccess ? (
              <Button size="sm" onClick={() => setShowCreateOffer((v) => !v)}>
                <Plus className="mr-1.5 h-4 w-4" aria-hidden="true" />
                {showCreateOffer ? "Cancel" : "New Offer"}
              </Button>
            ) : null
          }
        />

        {!authLoading && !canAccess ? (
          <Card>
            <CardContent className="flex items-center gap-3 p-6 text-sm">
              <ShieldAlert className="text-destructive h-5 w-5 shrink-0" aria-hidden="true" />
              <span>Strictly restricted to HR and Super Admin roles.</span>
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

            {showCreateOffer ? (
              <Card>
                <CardHeader>
                  <CardTitle className="text-base">Draft Offer</CardTitle>
                  <CardDescription>
                    Raw compensation amounts are never written to audit logs.
                  </CardDescription>
                </CardHeader>
                <CardContent>
                  <form onSubmit={handleCreateOffer} className="grid gap-3 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <SearchableSelect
                        options={submissionOptions}
                        value={submissionId}
                        onChange={setSubmissionId}
                        placeholder="Select candidate submission..."
                        searchPlaceholder="Search candidate or job..."
                        emptyMessage="No eligible submissions without offers."
                      />
                    </div>
                    <Input
                      required
                      maxLength={3}
                      placeholder="INR / USD"
                      value={currency}
                      onChange={(e) => setCurrency(e.target.value)}
                    />
                    <Input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="Base comp"
                      value={baseComp}
                      onChange={(e) => setBaseComp(e.target.value)}
                    />
                    <Input
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                    />
                    <Button type="submit" size="sm" disabled={!submissionId}>
                      Save Draft Offer
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Offers</CardTitle>
              </CardHeader>
              <CardContent>
                {loading ? (
                  <p className="text-muted-foreground text-sm">Loading offers...</p>
                ) : offers.length === 0 ? (
                  <EmptyState
                    icon={<UserCheck className="h-6 w-6" aria-hidden="true" />}
                    title="No offers drafted yet"
                    description="Create a draft offer linked to a candidate submission."
                  />
                ) : (
                  <ul className="divide-y text-sm">
                    {offers.map((o) => (
                      <li
                        key={o.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div>
                          <p className="font-medium">
                            {o.candidateName ?? "Candidate"} — {o.jobTitle ?? o.jobCode ?? "Job"}
                          </p>
                          <p className="text-muted-foreground font-mono text-xs">
                            {o.currency} {o.baseCompensation ?? "—"}
                            {o.startDate ? ` · Start: ${o.startDate}` : ""}
                          </p>
                        </div>
                        <div className="flex flex-wrap items-center gap-2">
                          <StatusBadge
                            status={
                              o.status === "ACCEPTED"
                                ? "PROCESSED"
                                : o.status === "DECLINED" || o.status === "WITHDRAWN"
                                  ? "FAILED"
                                  : o.status === "EXTENDED"
                                    ? "READY"
                                    : "IN_PROGRESS"
                            }
                            label={o.status}
                          />
                          {o.status === "DRAFT" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleOfferStatus(o.id, "EXTENDED")}
                            >
                              Extend
                            </Button>
                          ) : null}
                          {o.status === "EXTENDED" ? (
                            <Button
                              size="sm"
                              variant="outline"
                              onClick={() => void handleOfferStatus(o.id, "ACCEPTED")}
                            >
                              Mark Accepted
                            </Button>
                          ) : null}
                          {o.status === "ACCEPTED" ? (
                            <Button size="sm" onClick={() => void handleStartOnboarding(o.id)}>
                              Start Onboarding
                            </Button>
                          ) : null}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Onboarding Records</CardTitle>
              </CardHeader>
              <CardContent>
                {onboarding.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No onboarding records yet.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {onboarding.map((rec) => (
                      <li
                        key={rec.id}
                        className="flex flex-wrap items-center justify-between gap-2 py-3"
                      >
                        <div>
                          <p className="font-medium">
                            {rec.candidateName ?? "Employee"}{" "}
                            <span className="text-muted-foreground font-mono text-xs">
                              ({rec.employeeCode ?? "PENDING"})
                            </span>
                          </p>
                          <p className="text-muted-foreground text-xs">
                            HR Owner: {rec.hrOwnerName ?? "—"} ·{" "}
                            {rec.checklist.filter((c) => c.completed).length}/{rec.checklist.length}{" "}
                            checklist items done
                          </p>
                        </div>
                        <StatusBadge
                          status={
                            rec.status === "COMPLETED"
                              ? "PROCESSED"
                              : rec.status === "NO_SHOW"
                                ? "FAILED"
                                : "IN_PROGRESS"
                          }
                          label={rec.status}
                        />
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
            <TimesheetSummaryWidget
              title="HR Timesheet Compliance & Approvals"
              description="Organization-wide pending HR approvals, rejected/revision requests, and weekly compliance."
            />
            <HrFinanceWidget />
          </>
        )}
      </div>
    </AppShell>
  );
}
