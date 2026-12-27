"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface VendorDetail {
  vendor: {
    id: string;
    vendorCode: string;
    legalName: string;
    status: string;
    taxIdMasked: string | null;
    defaultPaymentTermsType: string;
    defaultPaymentTermsDays: number;
    defaultCurrency: string;
  };
  agreements: Array<{
    id: string;
    agreementReference: string;
    startDate: string;
    endDate: string | null;
    paymentTermsType: string;
    paymentTermsDays: number;
    status: string;
  }>;
}

export default function VendorDetailPage() {
  const params = useParams<{ id: string }>();
  const vendorId = params.id;
  const [detail, setDetail] = React.useState<VendorDetail | null>(null);
  const [error, setError] = React.useState<string | null>(null);
  const [ref, setRef] = React.useState("");
  const [startDate, setStartDate] = React.useState("");
  const [terms, setTerms] = React.useState("NET_30");

  const load = React.useCallback(async () => {
    const res = await fetch(`/api/vendors/${vendorId}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Unable to load vendor.");
      return;
    }
    const body = (await res.json()) as { data?: VendorDetail };
    setDetail(body.data ?? null);
  }, [vendorId]);

  React.useEffect(() => {
    void load();
  }, [load]);

  async function addAgreement(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const res = await fetch(`/api/vendors/${vendorId}/agreements`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        agreementReference: ref.trim(),
        startDate,
        paymentTermsType: terms,
      }),
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to create agreement.");
      return;
    }
    setRef("");
    setStartDate("");
    await load();
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <Link
          href="/vendors"
          className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Back to Vendors
        </Link>
        {error ? (
          <div
            role="alert"
            className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
          >
            {error}
          </div>
        ) : null}
        {detail ? (
          <>
            <PageHeader
              title={detail.vendor.legalName}
              description={`${detail.vendor.vendorCode} · Tax ID: ${detail.vendor.taxIdMasked ?? "—"} · Default: ${detail.vendor.defaultPaymentTermsType} (${detail.vendor.defaultPaymentTermsDays}d)`}
            />
            <Card>
              <CardHeader>
                <CardTitle className="text-base">Agreement History</CardTitle>
                <CardDescription>
                  Historical terms are preserved and never retroactively modify existing
                  obligations.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                <form onSubmit={addAgreement} className="grid gap-2 sm:grid-cols-4">
                  <Input
                    required
                    placeholder="Agreement reference"
                    value={ref}
                    onChange={(e) => setRef(e.target.value)}
                  />
                  <Input
                    required
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                  <select
                    aria-label="Agreement payment terms"
                    value={terms}
                    onChange={(e) => setTerms(e.target.value)}
                    className="border-input bg-background h-9 rounded-md border px-2 text-sm"
                  >
                    <option value="NET_7">Net 7</option>
                    <option value="NET_15">Net 15</option>
                    <option value="NET_30">Net 30</option>
                    <option value="NET_45">Net 45</option>
                    <option value="NET_60">Net 60</option>
                  </select>
                  <Button type="submit" size="sm">
                    Add Agreement
                  </Button>
                </form>
                {detail.agreements.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No agreements recorded yet.</p>
                ) : (
                  <ul className="divide-y text-sm">
                    {detail.agreements.map((a) => (
                      <li key={a.id} className="flex flex-wrap items-center justify-between py-2">
                        <div>
                          <span className="font-mono font-medium">{a.agreementReference}</span>
                          <span className="text-muted-foreground ml-2 text-xs">
                            {a.startDate} → {a.endDate ?? "Open"}
                          </span>
                        </div>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline">
                            {a.paymentTermsType} ({a.paymentTermsDays}d)
                          </Badge>
                          <Badge variant="secondary">{a.status}</Badge>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
