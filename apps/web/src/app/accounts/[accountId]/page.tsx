"use client";

import * as React from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { ArrowLeft, Briefcase, Lock, UserPlus } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchableSelect, type SelectOption } from "@/components/shared/searchable-select";
import { StatusBadge } from "@/components/shared/status-badge";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";

interface AccountDetail {
  id: string;
  accountCode: string;
  name: string;
  industry: string | null;
  website: string | null;
  status: string;
  primaryOwnerName: string | null;
}

interface ContactRow {
  id: string;
  fullName: string;
  email: string | null;
  phoneE164: string | null;
  title: string | null;
  isPrimary: boolean;
}

interface MembershipRow {
  id: string;
  userId: string;
  userName: string | null;
  userEmail: string | null;
  membershipRole: string;
  canViewCommercial: boolean;
  canEditCommercial: boolean;
  endedAt: string | null;
}

interface CommercialTerms {
  currency: string;
  defaultBillRateMin: string | null;
  defaultBillRateMax: string | null;
  paymentTermsDays: number | null;
  markupPercent: string | null;
  contractReference: string | null;
  effectiveFrom: string;
  effectiveTo: string | null;
  notes: string | null;
}

export default function AccountDetailPage() {
  const params = useParams<{ accountId: string }>();
  const accountId = params.accountId;
  const { user } = useAuth();

  const [account, setAccount] = React.useState<AccountDetail | null>(null);
  const [contacts, setContacts] = React.useState<ContactRow[]>([]);
  const [memberships, setMemberships] = React.useState<MembershipRow[]>([]);
  const [terms, setTerms] = React.useState<CommercialTerms | null>(null);
  const [termsAllowed, setTermsAllowed] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [error, setError] = React.useState<string | null>(null);

  const [contactName, setContactName] = React.useState("");
  const [contactEmail, setContactEmail] = React.useState("");
  const [contactTitle, setContactTitle] = React.useState("");

  const [memberUserId, setMemberUserId] = React.useState("");
  const [canViewComm, setCanViewComm] = React.useState(false);
  const [canEditComm, setCanEditComm] = React.useState(false);
  const [userOptions, setUserOptions] = React.useState<SelectOption[]>([]);

  const isSuperAdmin = Boolean(user?.roles.includes("SUPER_ADMIN"));
  const canWriteAccount = Boolean(
    isSuperAdmin ||
    (user?.roles.includes("ACCOUNT_TEAM") && user.managedAccountIds?.includes?.(accountId)),
  );

  const loadAll = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [accRes, contactsRes, termsRes] = await Promise.all([
        fetch(`/api/v1/accounts/${accountId}`, { credentials: "same-origin", cache: "no-store" }),
        fetch(`/api/v1/accounts/${accountId}/contacts`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
        fetch(`/api/v1/accounts/${accountId}/commercial-terms`, {
          credentials: "same-origin",
          cache: "no-store",
        }),
      ]);

      if (!accRes.ok) {
        const body = (await accRes.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Account not found or access denied.");
        return;
      }

      setAccount(((await accRes.json()) as { data: AccountDetail }).data);
      if (contactsRes.ok) {
        setContacts(((await contactsRes.json()) as { data: ContactRow[] }).data);
      }
      if (termsRes.ok) {
        setTermsAllowed(true);
        setTerms(((await termsRes.json()) as { data: CommercialTerms | null }).data);
      } else {
        setTermsAllowed(false);
      }

      if (isSuperAdmin) {
        const memRes = await fetch(`/api/v1/accounts/${accountId}/memberships`, {
          credentials: "same-origin",
          cache: "no-store",
        });
        if (memRes.ok) {
          setMemberships(((await memRes.json()) as { data: MembershipRow[] }).data);
        }
      }
    } finally {
      setLoading(false);
    }
  }, [accountId, isSuperAdmin]);

  React.useEffect(() => {
    void loadAll();
  }, [loadAll]);

  React.useEffect(() => {
    if (isSuperAdmin) {
      void fetch("/api/v1/users/options", {
        credentials: "same-origin",
        cache: "no-store",
      })
        .then((r) => (r.ok ? r.json() : { data: [] }))
        .then(
          (payload: {
            data?: Array<{ id: string; fullName: string; email: string; roles: string[] }>;
          }) => {
            setUserOptions(
              (payload.data ?? []).map((u) => ({
                value: u.id,
                label: u.fullName,
                description: `${u.email}${u.roles.length ? ` · ${u.roles.join(", ")}` : ""}`,
              })),
            );
          },
        );
    }
  }, [isSuperAdmin]);

  async function handleAddContact(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const res = await fetch(`/api/v1/accounts/${accountId}/contacts`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        fullName: contactName.trim(),
        ...(contactEmail.trim() ? { email: contactEmail.trim() } : {}),
        ...(contactTitle.trim() ? { title: contactTitle.trim() } : {}),
      }),
    });
    if (res.ok) {
      setContactName("");
      setContactEmail("");
      setContactTitle("");
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to add contact.");
    }
  }

  async function handleAddMembership(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const res = await fetch(`/api/v1/accounts/${accountId}/memberships`, {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        userId: memberUserId.trim(),
        membershipRole: "ACCOUNT_MANAGER",
        canViewCommercial: canViewComm || canEditComm,
        canEditCommercial: canEditComm,
      }),
    });
    if (res.ok) {
      setMemberUserId("");
      setCanViewComm(false);
      setCanEditComm(false);
      await loadAll();
    } else {
      const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
      setError(body?.error?.message ?? "Failed to update membership.");
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <div>
          <Link
            href="/accounts"
            className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 text-sm"
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            Back to Accounts
          </Link>
        </div>

        {loading ? (
          <Card>
            <CardContent className="text-muted-foreground p-8 text-center text-sm">
              Loading account...
            </CardContent>
          </Card>
        ) : error && !account ? (
          <Card>
            <CardContent className="text-destructive p-6 text-sm">{error}</CardContent>
          </Card>
        ) : account ? (
          <>
            <PageHeader
              title={account.name}
              description={`${account.accountCode}${account.industry ? ` · ${account.industry}` : ""}`}
              actions={
                <div className="flex items-center gap-2">
                  <StatusBadge
                    status={
                      account.status === "ACTIVE"
                        ? "ACTIVE"
                        : account.status === "ON_HOLD"
                          ? "PENDING"
                          : "DRAFT"
                    }
                    label={account.status}
                  />
                  <Link href={`/jobs?accountId=${account.id}`}>
                    <Button variant="outline" size="sm">
                      <Briefcase className="mr-1.5 h-4 w-4" aria-hidden="true" />
                      View Jobs
                    </Button>
                  </Link>
                </div>
              }
            />

            {error ? (
              <div
                role="alert"
                className="border-destructive/40 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
              >
                {error}
              </div>
            ) : null}

            <Card>
              <CardHeader>
                <CardTitle className="text-base">Contacts</CardTitle>
                <CardDescription>Client hiring managers and stakeholders.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-4">
                {contacts.length === 0 ? (
                  <p className="text-muted-foreground text-sm">No contacts added yet.</p>
                ) : (
                  <ul className="divide-y">
                    {contacts.map((c) => (
                      <li key={c.id} className="flex items-center justify-between py-2 text-sm">
                        <div>
                          <p className="font-medium">
                            {c.fullName}{" "}
                            {c.isPrimary ? <Badge variant="secondary">Primary</Badge> : null}
                          </p>
                          <p className="text-muted-foreground text-xs">
                            {[c.title, c.email, c.phoneE164].filter(Boolean).join(" · ") || "—"}
                          </p>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
                {canWriteAccount ? (
                  <form onSubmit={handleAddContact} className="grid gap-2 pt-2 sm:grid-cols-4">
                    <Input
                      required
                      placeholder="Contact name"
                      value={contactName}
                      onChange={(e) => setContactName(e.target.value)}
                    />
                    <Input
                      type="email"
                      placeholder="Email"
                      value={contactEmail}
                      onChange={(e) => setContactEmail(e.target.value)}
                    />
                    <Input
                      placeholder="Title"
                      value={contactTitle}
                      onChange={(e) => setContactTitle(e.target.value)}
                    />
                    <Button type="submit" size="sm">
                      Add Contact
                    </Button>
                  </form>
                ) : null}
              </CardContent>
            </Card>

            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base">
                  <Lock className="h-4 w-4" aria-hidden="true" />
                  Commercial Terms
                </CardTitle>
                <CardDescription>
                  Restricted strictly to authorized commercial viewers and Super Admin.
                </CardDescription>
              </CardHeader>
              <CardContent className="text-sm">
                {!termsAllowed ? (
                  <p className="text-muted-foreground">
                    Commercial terms are hidden for your current account permissions.
                  </p>
                ) : !terms ? (
                  <p className="text-muted-foreground">No active commercial terms configured.</p>
                ) : (
                  <dl className="grid gap-3 sm:grid-cols-3">
                    <div>
                      <dt className="text-muted-foreground text-xs">Currency</dt>
                      <dd className="font-mono">{terms.currency}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Default Bill Rate Range</dt>
                      <dd className="font-mono">
                        {terms.defaultBillRateMin ?? "—"} – {terms.defaultBillRateMax ?? "—"}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Payment Terms</dt>
                      <dd>{terms.paymentTermsDays ? `${terms.paymentTermsDays} days` : "—"}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Effective From</dt>
                      <dd>{terms.effectiveFrom}</dd>
                    </div>
                    <div>
                      <dt className="text-muted-foreground text-xs">Contract Ref</dt>
                      <dd className="font-mono">{terms.contractReference ?? "—"}</dd>
                    </div>
                  </dl>
                )}
              </CardContent>
            </Card>

            {isSuperAdmin ? (
              <Card>
                <CardHeader>
                  <CardTitle className="flex items-center gap-2 text-base">
                    <UserPlus className="h-4 w-4" aria-hidden="true" />
                    Account Team Memberships
                  </CardTitle>
                  <CardDescription>
                    Controls ACCOUNT_TEAM access and explicit per-account commercial permissions.
                  </CardDescription>
                </CardHeader>
                <CardContent className="space-y-4">
                  {memberships.length === 0 ? (
                    <p className="text-muted-foreground text-sm">No members assigned yet.</p>
                  ) : (
                    <ul className="divide-y">
                      {memberships.map((m) => (
                        <li
                          key={m.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm"
                        >
                          <div>
                            <p className="font-medium">
                              {m.userName ?? m.userId}{" "}
                              <span className="text-muted-foreground text-xs">
                                ({m.userEmail ?? "—"})
                              </span>
                            </p>
                            <p className="text-muted-foreground text-xs">
                              {m.membershipRole} · Commercial View:{" "}
                              {m.canViewCommercial ? "Yes" : "No"} · Commercial Edit:{" "}
                              {m.canEditCommercial ? "Yes" : "No"}
                              {m.endedAt ? " · ENDED" : ""}
                            </p>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <form onSubmit={handleAddMembership} className="grid gap-3 pt-2 sm:grid-cols-4">
                    <div className="sm:col-span-2">
                      <SearchableSelect
                        options={userOptions}
                        value={memberUserId}
                        onChange={setMemberUserId}
                        placeholder="Select user..."
                        searchPlaceholder="Search name or email..."
                        emptyMessage="No active users found."
                      />
                    </div>
                    <div className="flex items-center gap-4 text-xs">
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={canViewComm}
                          onChange={(e) => setCanViewComm(e.target.checked)}
                        />
                        View Commercial
                      </label>
                      <label className="flex items-center gap-1.5">
                        <input
                          type="checkbox"
                          checked={canEditComm}
                          onChange={(e) => setCanEditComm(e.target.checked)}
                        />
                        Edit Commercial
                      </label>
                    </div>
                    <Button type="submit" size="sm" disabled={!memberUserId}>
                      Assign Member
                    </Button>
                  </form>
                </CardContent>
              </Card>
            ) : null}
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
