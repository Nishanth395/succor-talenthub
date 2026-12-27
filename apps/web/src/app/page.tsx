import { Database, Layers, Shield, Sparkles } from "lucide-react";
import { AppShell } from "@/components/shared/app-shell";
import { EmptyState } from "@/components/shared/empty-state";
import { JobAlertsSummaryWidget } from "@/components/job-alerts/job-alerts-summary-widget";
import { TimesheetSummaryWidget } from "@/components/timesheets/timesheet-summary-widget";
import { PageHeader } from "@/components/shared/page-header";
import { StatusBadge } from "@/components/shared/status-badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

const FOUNDATION_COMPONENTS = [
  {
    title: "Modular Monolith",
    description: "Next.js App Router + strict TypeScript + reusable neutral design tokens.",
    status: "READY" as const,
    icon: Layers,
    detail: "apps/web",
  },
  {
    title: "Database & Migrations",
    description: "PostgreSQL 16 + pgvector + Drizzle ORM with explicit SQL migrations.",
    status: "READY" as const,
    icon: Database,
    detail: "db/migrations",
  },
  {
    title: "AI Service",
    description: "Private FastAPI service with Vertex AI provider abstraction.",
    status: "READY" as const,
    icon: Sparkles,
    detail: "services/ai",
  },
  {
    title: "Identity & 5-Role RBAC",
    description: "Firebase Auth (identity only) + DB-authoritative 5-role RBAC & audit logs.",
    status: "READY" as const,
    icon: Shield,
    detail: "Phase 2",
  },
];

export default function HomePage() {
  return (
    <AppShell>
      <div className="space-y-6">
        <PageHeader
          title="Succor TalentHub"
          description="Phase 1 core scaffolding, tooling, and neutral token-based design system."
          badge={<StatusBadge status="IN_PROGRESS" label="Phase 1" />}
        />

        <section
          aria-label="Platform foundation status"
          className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
        >
          {FOUNDATION_COMPONENTS.map((item) => {
            const Icon = item.icon;
            return (
              <Card key={item.title} className="flex flex-col">
                <CardHeader className="pb-3">
                  <div className="flex items-center justify-between gap-2">
                    <div className="bg-muted text-foreground flex h-8 w-8 items-center justify-center rounded-md">
                      <Icon className="h-4 w-4" aria-hidden="true" />
                    </div>
                    <StatusBadge status={item.status} />
                  </div>
                  <CardTitle className="pt-2">{item.title}</CardTitle>
                  <CardDescription>{item.description}</CardDescription>
                </CardHeader>
                <CardContent className="mt-auto">
                  <span className="bg-muted text-muted-foreground inline-flex rounded px-2 py-0.5 font-mono text-xs">
                    {item.detail}
                  </span>
                </CardContent>
              </Card>
            );
          })}
        </section>

        <JobAlertsSummaryWidget />

        <TimesheetSummaryWidget />

        <EmptyState
          title="No recruitment workflows enabled yet"
          description="Authentication, shared candidate database, private GCS resume uploads, and job pipelines begin in Phase 2 once all Phase 1 exit checks pass."
        />
      </div>
    </AppShell>
  );
}
