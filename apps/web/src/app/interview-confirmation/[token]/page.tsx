"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { CalendarClock, CheckCircle2, Clock, ShieldCheck, XCircle } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

interface PublicConfirmationView {
  organizationName: string;
  interviewType: string;
  scheduledAtIso: string;
  scheduledAtDisplay: string;
  durationMinutes: number;
  timezone: string;
  status: string;
}

export default function InterviewConfirmationPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";

  const [view, setView] = React.useState<PublicConfirmationView | null>(null);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);
  const [submitting, setSubmitting] = React.useState(false);
  const [showDecline, setShowDecline] = React.useState(false);
  const [declineReason, setDeclineReason] = React.useState("");
  const [outcome, setOutcome] = React.useState<"CONFIRMED" | "DECLINED" | null>(null);

  React.useEffect(() => {
    let active = true;
    async function load() {
      if (!token) {
        setError("Invalid confirmation link.");
        setLoading(false);
        return;
      }
      try {
        const res = await fetch(
          `/api/public/interview-confirmations/respond?token=${encodeURIComponent(token)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as {
          data?: PublicConfirmationView;
          error?: { message?: string };
        } | null;
        if (!active) return;
        if (!res.ok || !body?.data) {
          setError(body?.error?.message ?? "This confirmation link is unavailable or expired.");
        } else {
          setView(body.data);
        }
      } catch {
        if (active) setError("Unable to reach confirmation service. Please try again.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  async function submitDecision(decision: "CONFIRMED" | "DECLINED") {
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/public/interview-confirmations/respond", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          decision,
          ...(decision === "DECLINED" && declineReason.trim()
            ? { declineReason: declineReason.trim() }
            : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? "Unable to record your response.");
        return;
      }
      setOutcome(decision);
    } catch {
      setError("Unable to submit your response. Please check your connection and try again.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="bg-muted/30 flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-md shadow-sm">
        <CardHeader className="space-y-2 text-center">
          <div className="bg-primary/10 text-primary mx-auto flex h-11 w-11 items-center justify-center rounded-full">
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">
            {view?.organizationName ?? "Interview Confirmation"}
          </CardTitle>
          <CardDescription>Confirm your availability for this scheduled session.</CardDescription>
        </CardHeader>

        <CardContent className="space-y-5">
          {loading ? (
            <p className="text-muted-foreground py-6 text-center text-sm">
              Verifying confirmation link...
            </p>
          ) : outcome ? (
            <div className="space-y-3 py-4 text-center">
              {outcome === "CONFIRMED" ? (
                <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
              ) : (
                <XCircle className="mx-auto h-10 w-10 text-amber-600" aria-hidden="true" />
              )}
              <h2 className="text-base font-semibold">
                {outcome === "CONFIRMED" ? "Availability Confirmed" : "Response Recorded"}
              </h2>
              <p className="text-muted-foreground text-sm">
                {outcome === "CONFIRMED"
                  ? "Thank you! Your recruiter has been notified that you are confirmed to attend."
                  : "Thank you for letting us know. Your recruiter has been notified and will follow up."}
              </p>
              <p className="text-muted-foreground text-xs">
                This single-use link has now been closed.
              </p>
            </div>
          ) : error && !view ? (
            <div
              role="alert"
              className="border-destructive/30 bg-destructive/10 text-destructive rounded-md border p-4 text-center text-sm"
            >
              {error}
            </div>
          ) : view ? (
            <>
              <div className="bg-muted/50 space-y-3 rounded-lg border p-4 text-sm">
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Session Type</span>
                  <Badge variant="secondary">{view.interviewType}</Badge>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-muted-foreground">Date &amp; Time</span>
                  <span className="text-right font-medium">{view.scheduledAtDisplay}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Time Zone</span>
                  <span className="font-mono text-xs">{view.timezone}</span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-muted-foreground">Duration</span>
                  <span className="inline-flex items-center gap-1">
                    <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                    {view.durationMinutes} min
                  </span>
                </div>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="border-destructive/30 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-sm"
                >
                  {error}
                </div>
              ) : null}

              {!showDecline ? (
                <div className="flex flex-col gap-2">
                  <Button
                    className="w-full"
                    disabled={submitting}
                    onClick={() => void submitDecision("CONFIRMED")}
                  >
                    {submitting ? "Saving..." : "Confirm Availability"}
                  </Button>
                  <Button
                    variant="outline"
                    className="w-full"
                    disabled={submitting}
                    onClick={() => setShowDecline(true)}
                  >
                    Unable to Attend
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="space-y-1.5">
                    <label htmlFor="decline-reason" className="text-sm font-medium">
                      Reason (optional)
                    </label>
                    <textarea
                      id="decline-reason"
                      rows={3}
                      maxLength={500}
                      value={declineReason}
                      onChange={(e) => setDeclineReason(e.target.value)}
                      placeholder="Let your recruiter know if you'd like to reschedule..."
                      className="border-input bg-background focus-visible:ring-ring w-full rounded-md border px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2"
                    />
                  </div>
                  <div className="flex gap-2">
                    <Button
                      variant="outline"
                      className="flex-1"
                      disabled={submitting}
                      onClick={() => setShowDecline(false)}
                    >
                      Back
                    </Button>
                    <Button
                      variant="destructive"
                      className="flex-1"
                      disabled={submitting}
                      onClick={() => void submitDecision("DECLINED")}
                    >
                      {submitting ? "Sending..." : "Decline & Notify"}
                    </Button>
                  </div>
                </div>
              )}

              <p className="text-muted-foreground flex items-center justify-center gap-1.5 text-xs">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Secure single-use confirmation link
              </p>
            </>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
