"use client";

import * as React from "react";
import { FilePlus2 } from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface IntakeRow {
  id: string;
  extractedTitle: string;
  status: string;
  createdAt: string;
}

export function AccountIntakeWidget() {
  const { user } = useAuth();
  const [rows, setRows] = React.useState<IntakeRow[]>([]);
  const [accountId, setAccountId] = React.useState("");
  const [rawText, setRawText] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const isAccountTeam = Boolean(user?.roles.includes("ACCOUNT_TEAM"));

  const load = React.useCallback(async () => {
    if (!isAccountTeam) return;
    const res = await fetch("/api/requirement-intakes", {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (res.ok) {
      const body = (await res.json()) as { data?: IntakeRow[] };
      setRows(body.data ?? []);
    }
  }, [isAccountTeam]);

  React.useEffect(() => {
    void load();
  }, [load]);

  if (!isAccountTeam) return null;

  async function submit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    setMessage(null);
    const res = await fetch("/api/requirement-intakes", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        sourceType: "PASTE",
        accountId: accountId.trim(),
        rawText: rawText.trim(),
      }),
    });
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    if (!res.ok) {
      setError(body?.error?.message ?? "Unable to submit requirement intake.");
      return;
    }
    setAccountId("");
    setRawText("");
    setMessage("Requirement submitted for Manager approval.");
    await load();
  }

  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <FilePlus2 className="h-4 w-4" aria-hidden="true" />
          Requirement Intake (Managed Accounts Only)
        </CardTitle>
        <CardDescription>
          Submit vendor/client job descriptions for mandatory Manager approval. Unrestricted
          candidate recommendations are never shown here.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? <p className="text-destructive text-xs">{error}</p> : null}
        {message ? <p className="text-xs text-emerald-700">{message}</p> : null}
        <form onSubmit={submit} className="space-y-2">
          <Input
            required
            placeholder="Managed Account UUID"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          />
          <textarea
            required
            rows={3}
            minLength={10}
            maxLength={20000}
            placeholder="Paste job requirement text (treated as untrusted input, requires human review)..."
            value={rawText}
            onChange={(e) => setRawText(e.target.value)}
            className="border-input bg-background w-full rounded-md border px-3 py-2 text-xs"
          />
          <Button type="submit" size="sm">
            Submit for Review
          </Button>
        </form>
        {rows.length > 0 ? (
          <ul className="divide-y pt-2 text-xs">
            {rows.map((r) => (
              <li key={r.id} className="flex items-center justify-between py-1.5">
                <span className="truncate font-medium">{r.extractedTitle}</span>
                <Badge variant="outline">{r.status}</Badge>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}
