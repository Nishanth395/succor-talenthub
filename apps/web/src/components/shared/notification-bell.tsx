"use client";

import * as React from "react";
import Link from "next/link";
import { Bell, Check } from "lucide-react";
import { Button } from "@/components/ui/button";

interface BellNotificationItem {
  id: string;
  category: string;
  severity: "INFO" | "ACTION_REQUIRED" | "WARNING" | "URGENT";
  title: string;
  body: string;
  actionUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

/**
 * Authenticated header notification bell with unread count badge,
 * recent notifications dropdown, and one-click mark-as-read.
 */
export function NotificationBell() {
  const [open, setOpen] = React.useState(false);
  const [unreadCount, setUnreadCount] = React.useState(0);
  const [items, setItems] = React.useState<BellNotificationItem[]>([]);
  const [loading, setLoading] = React.useState(false);
  const containerRef = React.useRef<HTMLDivElement>(null);

  const loadUnreadCount = React.useCallback(async () => {
    try {
      const res = await fetch("/api/notifications/unread-count", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: { unreadCount?: number } };
      setUnreadCount(json.data?.unreadCount ?? 0);
    } catch {
      // Non-fatal UI indicator failure
    }
  }, []);

  const loadRecent = React.useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch("/api/notifications?limit=8", {
        credentials: "same-origin",
        cache: "no-store",
      });
      if (!res.ok) return;
      const json = (await res.json()) as { data?: BellNotificationItem[] };
      setItems(json.data ?? []);
    } finally {
      setLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadUnreadCount();
  }, [loadUnreadCount]);

  React.useEffect(() => {
    function handleOutside(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    }
    if (open) {
      document.addEventListener("mousedown", handleOutside);
    }
    return () => document.removeEventListener("mousedown", handleOutside);
  }, [open]);

  async function handleToggle() {
    const next = !open;
    setOpen(next);
    if (next) {
      await Promise.all([loadUnreadCount(), loadRecent()]);
    }
  }

  async function handleMarkRead(id: string) {
    const res = await fetch(`/api/notifications/${id}/read`, {
      method: "PATCH",
      credentials: "same-origin",
    });
    if (!res.ok) return;
    setItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, readAt: new Date().toISOString() } : item)),
    );
    setUnreadCount((prev) => Math.max(0, prev - 1));
  }

  return (
    <div ref={containerRef} className="relative">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ""}`}
        aria-expanded={open}
        onClick={() => void handleToggle()}
        className="relative"
      >
        <Bell className="h-4 w-4" aria-hidden="true" />
        {unreadCount > 0 ? (
          <span
            aria-hidden="true"
            className="bg-primary text-primary-foreground absolute right-1 top-1 flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[10px] font-semibold leading-none"
          >
            {unreadCount > 99 ? "99+" : unreadCount}
          </span>
        ) : null}
      </Button>

      {open ? (
        <div
          role="dialog"
          aria-label="Recent notifications"
          className="border-border bg-popover text-popover-foreground absolute right-0 z-50 mt-2 w-80 max-w-[90vw] rounded-md border shadow-md"
        >
          <div className="border-border flex items-center justify-between border-b px-3 py-2">
            <span className="text-xs font-semibold">Notifications</span>
            <Link
              href="/notifications"
              onClick={() => setOpen(false)}
              className="text-primary text-[11px] font-medium hover:underline"
            >
              View all &amp; preferences
            </Link>
          </div>
          <div className="max-h-80 divide-y overflow-y-auto">
            {loading ? (
              <p className="text-muted-foreground p-4 text-center text-xs">Loading...</p>
            ) : items.length === 0 ? (
              <p className="text-muted-foreground p-4 text-center text-xs">No notifications yet.</p>
            ) : (
              items.map((item) => (
                <div
                  key={item.id}
                  className={`space-y-1 px-3 py-2.5 text-xs ${!item.readAt ? "bg-muted/40" : ""}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="font-medium leading-snug">{item.title}</span>
                    {!item.readAt ? (
                      <button
                        type="button"
                        aria-label="Mark notification as read"
                        onClick={() => void handleMarkRead(item.id)}
                        className="text-muted-foreground hover:text-foreground shrink-0 rounded p-0.5"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    ) : null}
                  </div>
                  <p className="text-muted-foreground line-clamp-2 text-[11px]">{item.body}</p>
                  <div className="flex items-center justify-between pt-0.5">
                    <span className="text-muted-foreground text-[10px]">
                      {new Date(item.createdAt).toLocaleString()}
                    </span>
                    {item.actionUrl ? (
                      <Link
                        href={item.actionUrl}
                        onClick={() => setOpen(false)}
                        className="text-primary text-[10px] hover:underline"
                      >
                        Open
                      </Link>
                    ) : null}
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      ) : null}
    </div>
  );
}
