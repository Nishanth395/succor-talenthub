"use client";

import * as React from "react";
import Link from "next/link";
import { Archive, Bell, Check, CheckCheck, Info } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { useAuth } from "@/components/shared/auth-provider";
import { EmptyState } from "@/components/shared/empty-state";
import { PageHeader } from "@/components/shared/page-header";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import {
  NOTIFICATION_CATEGORIES,
  NOTIFICATION_CATEGORY_LABELS,
  type NotificationCategory,
  type NotificationSeverity,
} from "@/modules/notifications/schemas";

type PageTab = "INBOX" | "ARCHIVED" | "PREFERENCES";

interface NotificationItem {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: string | null;
  archivedAt: string | null;
  createdAt: string;
}

interface PreferenceItem {
  category: NotificationCategory;
  inAppEnabled: boolean;
  emailEnabled: boolean;
}

export default function NotificationsPage() {
  const { user, loading: authLoading } = useAuth();
  const [tab, setTab] = React.useState<PageTab>("INBOX");
  const [items, setItems] = React.useState<NotificationItem[]>([]);
  const [unreadOnly, setUnreadOnly] = React.useState(false);
  const [categoryFilter, setCategoryFilter] = React.useState("");
  const [preferences, setPreferences] = React.useState<PreferenceItem[]>([]);
  const [emailMode, setEmailMode] = React.useState<string>("DRY_RUN");
  const [loading, setLoading] = React.useState(true);
  const [savingPrefs, setSavingPrefs] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [message, setMessage] = React.useState<string | null>(null);

  const loadList = React.useCallback(async (targetTab: PageTab, unread: boolean, cat: string) => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ limit: "50" });
      if (targetTab === "ARCHIVED") params.set("includeArchived", "true");
      if (targetTab === "INBOX" && unread) params.set("unreadOnly", "true");
      if (cat) params.set("category", cat);

      const res = await fetch(`/api/notifications?${params.toString()}`, {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load notifications.");
        setItems([]);
        return;
      }
      const json = (await res.json()) as {
        data?: NotificationItem[];
        meta?: { emailDeliveryMode?: string };
      };
      setItems(json.data ?? []);
      if (json.meta?.emailDeliveryMode) setEmailMode(json.meta.emailDeliveryMode);
    } catch {
      setError("Network error while loading notifications.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadPreferences = React.useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/notification-preferences", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to load notification preferences.");
        return;
      }
      const json = (await res.json()) as {
        data?: PreferenceItem[];
        meta?: { emailDeliveryMode?: string };
      };
      setPreferences(json.data ?? []);
      if (json.meta?.emailDeliveryMode) setEmailMode(json.meta.emailDeliveryMode);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    if (authLoading || !user) {
      setLoading(false);
      return;
    }
    if (tab === "PREFERENCES") {
      void loadPreferences();
    } else {
      void loadList(tab, unreadOnly, categoryFilter);
    }
  }, [authLoading, user, tab, unreadOnly, categoryFilter, loadList, loadPreferences]);

  async function handleMarkRead(id: string) {
    setError(null);
    const res = await fetch(`/api/notifications/${id}/read`, {
      method: "PATCH",
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Unable to mark notification as read.");
      return;
    }
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
    );
  }

  async function handleMarkAllRead() {
    setError(null);
    setMessage(null);
    const res = await fetch("/api/notifications/read-all", {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Unable to mark all notifications as read.");
      return;
    }
    const json = (await res.json()) as { data?: { updatedCount?: number } };
    setMessage(`Marked ${json.data?.updatedCount ?? 0} notification(s) as read.`);
    await loadList(tab, unreadOnly, categoryFilter);
  }

  async function handleArchive(id: string) {
    setError(null);
    const res = await fetch(`/api/notifications/${id}/archive`, {
      method: "POST",
      credentials: "same-origin",
    });
    if (!res.ok) {
      setError("Unable to archive notification.");
      return;
    }
    setItems((prev) => prev.filter((item) => item.id !== id));
  }

  async function handleSavePreferences() {
    setSavingPrefs(true);
    setError(null);
    setMessage(null);
    try {
      const res = await fetch("/api/notification-preferences", {
        method: "PATCH",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          preferences: preferences.map((p) => ({
            category: p.category,
            inAppEnabled: p.inAppEnabled,
            emailEnabled: p.emailEnabled,
          })),
        }),
      });
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as {
          error?: { message?: string };
        } | null;
        setError(body?.error?.message ?? "Unable to save preferences.");
        return;
      }
      setMessage("Notification preferences saved.");
    } finally {
      setSavingPrefs(false);
    }
  }

  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Notifications"
          description="Your personal notification inbox and delivery channel preferences."
          badge={<Badge variant="outline">Email Mode: {emailMode}</Badge>}
          actions={
            tab === "INBOX" && items.some((i) => !i.readAt) ? (
              <Button variant="outline" size="sm" onClick={() => void handleMarkAllRead()}>
                <CheckCheck className="h-4 w-4" aria-hidden="true" />
                Mark all read
              </Button>
            ) : null
          }
        />

        <div className="border-primary/25 bg-muted/40 text-muted-foreground flex items-start gap-2.5 rounded-md border px-4 py-3 text-xs">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span>
            Email delivery is currently configured in <strong>{emailMode}</strong> mode — no real
            emails are sent during development. Delivery attempts are recorded safely in PostgreSQL.
          </span>
        </div>

        <div className="flex flex-wrap gap-2 border-b pb-3" role="tablist">
          {(
            [
              ["INBOX", "Inbox"],
              ["ARCHIVED", "Archived"],
              ["PREFERENCES", "Preferences"],
            ] as Array<[PageTab, string]>
          ).map(([id, label]) => (
            <Button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              variant={tab === id ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setMessage(null);
                setTab(id);
              }}
            >
              {label}
            </Button>
          ))}
        </div>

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

        {tab === "PREFERENCES" ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Per-Category Preferences</CardTitle>
              <CardDescription>
                Control which notification categories appear in-app or queue simulated email
                deliveries.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {loading ? (
                <p className="text-muted-foreground text-sm">Loading preferences...</p>
              ) : (
                <>
                  <div className="divide-y">
                    {preferences.map((pref) => (
                      <div
                        key={pref.category}
                        className="flex flex-col justify-between gap-2 py-3 sm:flex-row sm:items-center"
                      >
                        <div>
                          <p className="text-sm font-medium">
                            {NOTIFICATION_CATEGORY_LABELS[pref.category]}
                          </p>
                          <p className="text-muted-foreground font-mono text-[11px]">
                            {pref.category}
                          </p>
                        </div>
                        <div className="flex items-center gap-5 text-sm">
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={pref.inAppEnabled}
                              onChange={(e) =>
                                setPreferences((prev) =>
                                  prev.map((p) =>
                                    p.category === pref.category
                                      ? { ...p, inAppEnabled: e.target.checked }
                                      : p,
                                  ),
                                )
                              }
                            />
                            In-App
                          </label>
                          <label className="inline-flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={pref.emailEnabled}
                              onChange={(e) =>
                                setPreferences((prev) =>
                                  prev.map((p) =>
                                    p.category === pref.category
                                      ? { ...p, emailEnabled: e.target.checked }
                                      : p,
                                  ),
                                )
                              }
                            />
                            Email
                          </label>
                        </div>
                      </div>
                    ))}
                  </div>
                  <Button
                    type="button"
                    disabled={savingPrefs}
                    onClick={() => void handleSavePreferences()}
                  >
                    {savingPrefs ? "Saving..." : "Save Preferences"}
                  </Button>
                </>
              )}
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
              <select
                aria-label="Filter by notification category"
                value={categoryFilter}
                onChange={(e) => setCategoryFilter(e.target.value)}
                className="border-input bg-background h-9 rounded-md border px-3 text-sm"
              >
                <option value="">All categories</option>
                {NOTIFICATION_CATEGORIES.map((cat) => (
                  <option key={cat} value={cat}>
                    {NOTIFICATION_CATEGORY_LABELS[cat]}
                  </option>
                ))}
              </select>
              {tab === "INBOX" ? (
                <label className="inline-flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={unreadOnly}
                    onChange={(e) => setUnreadOnly(e.target.checked)}
                  />
                  Unread only
                </label>
              ) : null}
            </div>

            {loading ? (
              <p className="text-muted-foreground text-sm">Loading notifications...</p>
            ) : items.length === 0 ? (
              <EmptyState
                icon={<Bell className="h-5 w-5" aria-hidden="true" />}
                title={tab === "ARCHIVED" ? "No archived notifications" : "You're all caught up"}
                description={
                  tab === "ARCHIVED"
                    ? "Archived notifications will appear here."
                    : "Future reminders, timesheets, vendor payment alerts, and job match notifications will appear here."
                }
              />
            ) : (
              <div className="space-y-2">
                {items.map((item) => (
                  <Card key={item.id} className={!item.readAt ? "border-primary/40" : ""}>
                    <CardContent className="flex flex-col justify-between gap-3 pt-4 sm:flex-row sm:items-start">
                      <div className="space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold">{item.title}</span>
                          <Badge variant="outline">
                            {NOTIFICATION_CATEGORY_LABELS[item.category]}
                          </Badge>
                          {!item.readAt ? <Badge variant="default">Unread</Badge> : null}
                        </div>
                        <p className="text-muted-foreground text-xs">{item.body}</p>
                        <div className="text-muted-foreground flex flex-wrap items-center gap-3 pt-1 text-[11px]">
                          <span>{new Date(item.createdAt).toLocaleString()}</span>
                          {item.actionUrl ? (
                            <Link href={item.actionUrl} className="text-primary hover:underline">
                              Open link
                            </Link>
                          ) : null}
                        </div>
                      </div>
                      <div className="flex shrink-0 gap-2">
                        {!item.readAt && tab === "INBOX" ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => void handleMarkRead(item.id)}
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Read
                          </Button>
                        ) : null}
                        {tab === "INBOX" ? (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void handleArchive(item.id)}
                          >
                            <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            Archive
                          </Button>
                        ) : null}
                      </div>
                    </CardContent>
                  </Card>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </AppShell>
  );
}
