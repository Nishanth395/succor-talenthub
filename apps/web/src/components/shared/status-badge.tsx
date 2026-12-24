import { Badge, type BadgeProps } from "@/components/ui/badge";

export type SemanticStatus =
  | "DRAFT"
  | "PENDING"
  | "IN_PROGRESS"
  | "ACTIVE"
  | "READY"
  | "PROCESSED"
  | "HEALTHY"
  | "FAILED"
  | "ERROR"
  | "PLANNED";

const STATUS_STYLE_MAP: Record<
  SemanticStatus,
  { label: string; variant: NonNullable<BadgeProps["variant"]> }
> = {
  DRAFT: { label: "Draft", variant: "neutral" },
  PLANNED: { label: "Planned", variant: "neutral" },
  PENDING: { label: "Pending", variant: "warning" },
  IN_PROGRESS: { label: "In Progress", variant: "info" },
  ACTIVE: { label: "Active", variant: "success" },
  READY: { label: "Ready", variant: "success" },
  PROCESSED: { label: "Processed", variant: "success" },
  HEALTHY: { label: "Healthy", variant: "success" },
  FAILED: { label: "Failed", variant: "danger" },
  ERROR: { label: "Error", variant: "danger" },
};

export interface StatusBadgeProps {
  status: SemanticStatus;
  label?: string;
  className?: string;
}

export function StatusBadge({ status, label, className }: StatusBadgeProps) {
  const config = STATUS_STYLE_MAP[status];
  return (
    <Badge variant={config.variant} className={className}>
      {label ?? config.label}
    </Badge>
  );
}
