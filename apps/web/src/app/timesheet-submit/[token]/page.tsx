"use client";

import * as React from "react";
import { useParams } from "next/navigation";
import { CalendarDays, CheckCircle2, Clock, ShieldCheck } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface EntryDraft {
  entryDate: string;
  entryType: "WORK" | "LEAVE" | "HOLIDAY" | "OVERTIME";
  hours: number;
  description?: string;
}

interface PublicTimesheetView {
  periodStart: string;
  periodEnd: string;
  expectedWeeklyHours: number;
  workingDays: string[];
  status: string;
  entries: EntryDraft[];
}

function buildWeekDays(periodStart: string, periodEnd: string): string[] {
  const days: string[] = [];
  const start = new Date(`${periodStart}T00:00:00Z`);
  const end = new Date(`${periodEnd}T00:00:00Z`);
  for (let d = new Date(start); d <= end; d.setUTCDate(d.getUTCDate() + 1)) {
    days.push(d.toISOString().slice(0, 10));
  }
  return days;
}

export default function PublicTimesheetSubmitPage() {
  const params = useParams<{ token: string }>();
  const token = typeof params.token === "string" ? params.token : "";

  const [view, setView] = React.useState<PublicTimesheetView | null>(null);
  const [entries, setEntries] = React.useState<EntryDraft[]>([]);
  const [notes, setNotes] = React.useState("");
  const [loading, setLoading] = React.useState(true);
  const [submitting, setSubmitting] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [doneHours, setDoneHours] = React.useState<number | null>(null);

  React.useEffect(() => {
    let active = true;
    async function load() {
      if (!token) {
        setError("Invalid timesheet submission link.");
        setLoading(false);
        return;
      }
      try {
        const res = await fetch(
          `/api/public/timesheets/submit?token=${encodeURIComponent(token)}`,
          { cache: "no-store" },
        );
        const body = (await res.json().catch(() => null)) as {
          data?: PublicTimesheetView;
          error?: { message?: string };
        } | null;
        if (!active) return;
        if (!res.ok || !body?.data) {
          setError(body?.error?.message ?? "This timesheet link is unavailable or expired.");
        } else {
          setView(body.data);
          if (body.data.entries.length > 0) {
            setEntries(body.data.entries);
          } else {
            const dates = buildWeekDays(body.data.periodStart, body.data.periodEnd);
            setEntries(
              dates.slice(0, 5).map((d) => ({ entryDate: d, entryType: "WORK", hours: 8 })),
            );
          }
        }
      } catch {
        if (active) setError("Unable to reach timesheet service.");
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [token]);

  const totalHours = entries.reduce((s, e) => s + (Number.isFinite(e.hours) ? e.hours : 0), 0);

  async function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      const res = await fetch("/api/public/timesheets/submit", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          token,
          entries: entries.map((en) => ({
            entryDate: en.entryDate,
            entryType: en.entryType,
            hours: Number(en.hours) || 0,
            ...(en.description?.trim() ? { description: en.description.trim() } : {}),
          })),
          ...(notes.trim() ? { notes: notes.trim() } : {}),
        }),
      });
      const body = (await res.json().catch(() => null)) as {
        data?: { totalHours: number };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        setError(body?.error?.message ?? "Failed to submit timesheet.");
        return;
      }
      setDoneHours(body?.data?.totalHours ?? totalHours);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="bg-muted/30 flex min-h-screen items-center justify-center p-4">
      <Card className="w-full max-w-xl shadow-sm">
        <CardHeader className="space-y-1 text-center">
          <div className="bg-primary/10 text-primary mx-auto flex h-10 w-10 items-center justify-center rounded-full">
            <CalendarDays className="h-5 w-5" aria-hidden="true" />
          </div>
          <CardTitle className="text-xl">Weekly Timesheet Submission</CardTitle>
          <CardDescription>
            Succor Technology Services · Secure single-use submission link
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {loading ? (
            <p className="text-muted-foreground py-6 text-center text-sm">Verifying link...</p>
          ) : doneHours !== null ? (
            <div className="space-y-2 py-6 text-center">
              <CheckCircle2 className="mx-auto h-10 w-10 text-emerald-600" aria-hidden="true" />
              <h2 className="text-base font-semibold">Timesheet Submitted</h2>
              <p className="text-muted-foreground text-sm">
                Recorded {doneHours.toFixed(2)} hours. Your recruiter has been notified for review.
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
            <form onSubmit={handleSubmit} className="space-y-4">
              <div className="bg-muted/50 flex flex-wrap items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs">
                <span>
                  Period: <strong>{view.periodStart}</strong> to <strong>{view.periodEnd}</strong>
                </span>
                <Badge variant="outline">Expected: {view.expectedWeeklyHours}h</Badge>
              </div>

              {error ? (
                <div
                  role="alert"
                  className="border-destructive/30 bg-destructive/10 text-destructive rounded-md border px-3 py-2 text-xs"
                >
                  {error}
                </div>
              ) : null}

              <div className="space-y-2">
                {entries.map((entry, idx) => (
                  <div
                    key={`${entry.entryDate}-${idx}`}
                    className="grid grid-cols-3 items-center gap-2 text-sm"
                  >
                    <span className="font-mono text-xs">{entry.entryDate}</span>
                    <select
                      aria-label={`Entry type for ${entry.entryDate}`}
                      value={entry.entryType}
                      onChange={(e) => {
                        const val = e.target.value as EntryDraft["entryType"];
                        setEntries((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, entryType: val } : row)),
                        );
                      }}
                      className="border-input bg-background h-9 rounded-md border px-2 text-xs"
                    >
                      <option value="WORK">Work</option>
                      <option value="LEAVE">Leave</option>
                      <option value="HOLIDAY">Holiday</option>
                      <option value="OVERTIME">Overtime</option>
                    </select>
                    <Input
                      type="number"
                      min={0}
                      max={24}
                      step="0.25"
                      aria-label={`Hours for ${entry.entryDate}`}
                      value={entry.hours}
                      onChange={(e) => {
                        const val = Number(e.target.value);
                        setEntries((prev) =>
                          prev.map((row, i) => (i === idx ? { ...row, hours: val } : row)),
                        );
                      }}
                    />
                  </div>
                ))}
              </div>

              <div className="flex items-center justify-between text-sm font-medium">
                <span className="inline-flex items-center gap-1.5">
                  <Clock className="h-4 w-4" aria-hidden="true" />
                  Total Hours
                </span>
                <span className="font-mono">{totalHours.toFixed(2)}h</span>
              </div>

              <Input
                placeholder="Optional notes for your reviewer"
                value={notes}
                maxLength={2000}
                onChange={(e) => setNotes(e.target.value)}
              />

              <Button type="submit" className="w-full" disabled={submitting}>
                {submitting ? "Submitting..." : "Submit Weekly Timesheet"}
              </Button>

              <p className="text-muted-foreground flex items-center justify-center gap-1.5 text-xs">
                <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                Single-use link — expires automatically upon submission
              </p>
            </form>
          ) : null}
        </CardContent>
      </Card>
    </main>
  );
}
