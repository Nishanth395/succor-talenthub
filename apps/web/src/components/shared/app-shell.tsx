"use client";

import * as React from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  BellRing,
  Briefcase,
  Building2,
  ClipboardList,
  Clock,
  FileText,
  Landmark,
  LayoutDashboard,
  Mail,
  Menu,
  Search,
  ShieldCheck,
  Store,
  UserCheck,
  Users,
  X,
} from "lucide-react";
import { useAuth } from "@/components/shared/auth-provider";
import { NotificationBell } from "@/components/shared/notification-bell";
import { Button } from "@/components/ui/button";
import { filterNavItemsForRoles } from "@/lib/auth/navigation";
import { ROLE_LABELS } from "@/lib/constants/roles";
import { cn } from "@/lib/utils";

export interface NavItem {
  label: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  phase: string;
}

const NAV_ITEMS: NavItem[] = [
  { label: "Overview", href: "/", icon: LayoutDashboard, phase: "Phase 1" },
  { label: "Candidates", href: "/candidates", icon: Users, phase: "Phase 4" },
  { label: "Search", href: "/search", icon: Search, phase: "Phase 6" },
  { label: "Job Alerts", href: "/job-alerts", icon: BellRing, phase: "Phase D6" },
  { label: "Jobs", href: "/jobs", icon: Briefcase, phase: "Phase 5" },
  { label: "Accounts", href: "/accounts", icon: Building2, phase: "Phase 5" },
  { label: "HR & Onboarding", href: "/hr", icon: UserCheck, phase: "Phase 7" },
  { label: "Timesheets", href: "/timesheets", icon: Clock, phase: "Phase D4" },
  { label: "Vendors", href: "/vendors", icon: Store, phase: "Phase D5" },
  { label: "Invoices", href: "/invoices", icon: FileText, phase: "Phase D5" },
  { label: "Payments", href: "/payments", icon: Landmark, phase: "Phase D5" },
  { label: "Integrations", href: "/integrations", icon: Mail, phase: "Phase 8" },
  { label: "Audit Logs", href: "/audit-logs", icon: ClipboardList, phase: "Phase 7" },
  { label: "Admin", href: "/admin/users", icon: ShieldCheck, phase: "Phase 2" },
  { label: "Automations", href: "/admin/automations", icon: Clock, phase: "Phase D2" },
];

export interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const pathname = usePathname();
  const { user, signOut } = useAuth();
  const [mobileMenuOpen, setMobileMenuOpen] = React.useState(false);

  const visibleNavItems = React.useMemo(
    () => filterNavItemsForRoles(NAV_ITEMS, user?.roles),
    [user?.roles],
  );

  const navigationList = (
    <nav aria-label="Main navigation" className="flex flex-1 flex-col gap-1 p-3">
      {visibleNavItems.map((item) => {
        const Icon = item.icon;
        const isCurrent = item.href === pathname;
        const isPlanned = item.href.startsWith("#");

        return (
          <Link
            key={item.label}
            href={item.href}
            aria-current={isCurrent ? "page" : undefined}
            aria-disabled={isPlanned || undefined}
            onClick={(event) => {
              if (isPlanned) {
                event.preventDefault();
              } else {
                setMobileMenuOpen(false);
              }
            }}
            className={cn(
              "flex items-center justify-between rounded-md px-3 py-2 text-sm font-medium transition-colors",
              isCurrent
                ? "bg-sidebar-accent text-sidebar-accent-foreground"
                : isPlanned
                  ? "text-muted-foreground cursor-not-allowed opacity-75"
                  : "text-sidebar-foreground hover:bg-sidebar-accent hover:text-sidebar-accent-foreground",
            )}
          >
            <span className="flex items-center gap-2.5">
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{item.label}</span>
            </span>
            {isPlanned ? (
              <span className="bg-muted text-muted-foreground rounded px-1.5 py-0.5 font-mono text-[10px]">
                {item.phase}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );

  return (
    <div className="bg-background text-foreground flex min-h-screen w-full">
      {/* Desktop Sidebar */}
      <aside className="border-sidebar-border bg-sidebar hidden w-64 shrink-0 flex-col border-r md:flex">
        <div className="border-sidebar-border flex h-14 items-center gap-2.5 border-b px-4">
          <div
            className="bg-primary text-primary-foreground flex h-8 w-8 items-center justify-center rounded-md text-xs font-semibold"
            aria-hidden="true"
          >
            ST
          </div>
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold leading-tight">Succor TalentHub</p>
            <p className="text-muted-foreground truncate text-xs">Succor Technology Services</p>
          </div>
        </div>
        {navigationList}
        <div className="border-sidebar-border text-muted-foreground border-t p-4 text-xs">
          <p className="text-sidebar-foreground font-medium">Phase 1 Foundation</p>
          <p className="mt-0.5">Neutral design tokens active</p>
        </div>
      </aside>

      {/* Mobile Drawer Overlay */}
      {mobileMenuOpen ? (
        <div className="fixed inset-0 z-50 flex md:hidden" role="dialog" aria-modal="true">
          <div
            className="bg-foreground/25 fixed inset-0 backdrop-blur-sm"
            onClick={() => setMobileMenuOpen(false)}
            aria-hidden="true"
          />
          <aside className="border-sidebar-border bg-sidebar relative z-10 flex w-72 max-w-[85vw] flex-col border-r shadow-lg">
            <div className="border-sidebar-border flex h-14 items-center justify-between border-b px-4">
              <div className="flex items-center gap-2">
                <div className="bg-primary text-primary-foreground flex h-7 w-7 items-center justify-center rounded-md text-xs font-semibold">
                  ST
                </div>
                <span className="text-sm font-semibold">Succor TalentHub</span>
              </div>
              <Button
                variant="ghost"
                size="icon"
                aria-label="Close navigation menu"
                onClick={() => setMobileMenuOpen(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </div>
            {navigationList}
          </aside>
        </div>
      ) : null}

      {/* Main Content Area */}
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="bg-background/95 sticky top-0 z-30 flex h-14 items-center justify-between border-b px-4 backdrop-blur sm:px-6">
          <div className="flex items-center gap-3">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden"
              aria-label="Open navigation menu"
              onClick={() => setMobileMenuOpen(true)}
            >
              <Menu className="h-5 w-5" />
            </Button>
            <span className="text-muted-foreground text-sm font-medium">Workspace Foundation</span>
          </div>
          <div className="text-muted-foreground flex items-center gap-3 text-xs">
            <span className="bg-muted/50 hidden rounded-md border px-2 py-1 font-mono sm:inline-flex">
              asia-south1
            </span>
            {user ? (
              <div className="flex items-center gap-2">
                <NotificationBell />
                <span className="text-foreground hidden text-xs font-medium sm:inline">
                  {user.fullName}
                  {user.roles[0] ? ` · ${ROLE_LABELS[user.roles[0]]}` : ""}
                </span>
                <Button variant="outline" size="sm" onClick={() => void signOut()}>
                  Sign out
                </Button>
              </div>
            ) : (
              <Link
                href="/login"
                className="text-foreground hover:bg-accent rounded-md border px-2.5 py-1 text-xs font-medium transition-colors"
              >
                Sign in
              </Link>
            )}
          </div>
        </header>

        <main className="mx-auto w-full max-w-6xl flex-1 p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}
