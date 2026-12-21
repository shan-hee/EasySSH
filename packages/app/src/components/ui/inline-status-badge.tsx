import type { ReactNode } from "react"
import { cn } from "@/lib/utils"

export function InlineStatusBadge({ label, status, children }: { label: string; status?: string; children?: ReactNode }) {
  if (!status) return <span className="block truncate text-sm" title={label}>{children ?? label}</span>
  return (
    <span className={cn(
      "inline-flex min-w-0 items-center gap-1.5 text-xs font-medium",
      (status === "success" || status === "connected" || status === "reachable") && "text-positive",
      (status === "failure" || status === "timeout" || status === "unreachable") && "text-negative",
      (status === "warning" || status === "partial" || status === "unknown") && "text-caution",
      (status === "pending" || status === "canceled" || status === "inactive") && "text-muted-foreground",
    )} title={label}>
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{children ?? label}</span>
    </span>
  )
}
