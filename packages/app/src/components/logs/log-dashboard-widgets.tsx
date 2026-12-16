import type { Table } from "@tanstack/react-table"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { CopyCheckIcon } from "@/components/animate-ui/icons/copy-check"
import { PageLoading } from "@/components/page-loading"
import { Button } from "@/components/ui/button"
import { ColumnVisibility } from "@/components/ui/column-visibility"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import { cn } from "@/lib/utils"

export function InlineStatusBadge({ label, status }: { label: string; status?: string }) {
  if (!status) return <span className="block truncate text-sm" title={label}>{label}</span>
  return (
    <span className={cn(
      "inline-flex min-w-0 items-center gap-1.5 text-xs font-medium",
      status === "success" && "text-positive",
      (status === "failure" || status === "timeout") && "text-negative",
      (status === "warning" || status === "partial" || status === "unknown") && "text-caution",
      (status === "pending" || status === "canceled") && "text-muted-foreground",
    )} title={label}>
      <span className="size-1.5 shrink-0 rounded-full bg-current" />
      <span className="truncate">{label}</span>
    </span>
  )
}

// Keep the time, action and outcome visible. Do not surface web-only fields on desktop.
const optionalColumns: Record<string, string> = {
  server_name: "columnServer", resource: "columnResource", username: "columnUser",
  duration: "columnDuration", duration_ms: "columnDuration", type: "columnType",
  category: "columnCategory", ip: "columnIp", source: "columnSource", files: "columnFiles",
  progress: "columnProgress", result: "columnResult", details: "columnDetails",
}

export function LogColumns<T>({ table, t }: { table: Table<T>; t: (key: string) => string }) {
  return (
    <ColumnVisibility columns={table.getAllLeafColumns().flatMap(column => {
      const label = optionalColumns[column.id]
      if (!label) return []
      return [{
        id: column.id,
        label: t(label),
        visible: column.getIsVisible(),
        onToggle: () => column.toggleVisibility(),
      }]
    })} />
  )
}

export function LogPayload({
  title, value, loading, copyLabel, copyFailed,
}: {
  title: string
  value: string
  loading: boolean
  copyLabel: string
  copyFailed: string
}) {
  const { isCopied, copyToClipboard } = useCopyToClipboard()
  if (!loading && (!value?.trim() || value === "-" || value === "—")) return null
  return (
    <section className="pt-1">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{title}</h3>
        <Button variant="ghost" size="icon-sm" disabled={!value || value === "-" || loading}
          aria-label={copyLabel} title={copyLabel}
          onClick={() => void copyToClipboard(value).catch(() => toast.error(copyFailed))}>
          <CopyCheckIcon copied={isCopied} size={16} />
        </Button>
      </div>
      {loading ? <PageLoading className="min-h-24" /> : (
        <pre tabIndex={0} className="scrollbar-custom max-h-[42dvh] overflow-auto overscroll-contain rounded-md bg-surface-hover p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
          {value || "—"}
        </pre>
      )}
    </section>
  )
}

export function LogLoadError({ message, retry, pending }: { message: string; retry: () => void; pending: boolean }) {
  const { t } = useTranslation("common")
  return (
    <div role="alert" className="flex min-w-0 items-center justify-between gap-2 text-sm text-negative">
      <span className="min-w-0 [overflow-wrap:anywhere]">{message}</span>
      <Button size="sm" variant="outline" disabled={pending} onClick={retry}>{t("retry")}</Button>
    </div>
  )
}
