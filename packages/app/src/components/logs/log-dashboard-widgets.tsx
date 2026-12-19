import type { Table } from "@tanstack/react-table"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { CopyCheckIcon } from "@/components/animate-ui/icons/copy-check"
import { PageLoading } from "@/components/page-loading"
import { Button } from "@/components/ui/button"
import { TableColumnVisibility } from "@/components/ui/column-visibility"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import type { OperationRecordSummary, OperationRecordStatus } from "@/lib/api/operation-records"
import { formatLogBytes, formatLogDuration } from "@/components/logs/log-table-parts"
import { cn } from "@/lib/utils"
import {
  AlertTriangle,
  CheckCircle2,
  Clock3,
  HardDrive,
  ListChecks,
  PlayCircle,
  Server,
  TrendingUp,
} from "lucide-react"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"

// Keep the time, action and outcome visible. Do not surface web-only fields on desktop.
const optionalColumns: Record<string, string> = {
  server_name: "columnServer", resource: "columnResource",
  duration: "columnDuration", duration_ms: "columnDuration", type: "columnType",
  category: "columnCategory", ip: "columnIp", source: "columnSource", files: "columnFiles",
  progress: "columnProgress", result: "columnResult", details: "columnDetails",
}

export function LogColumns<T>({ table, t }: { table: Table<T>; t: (key: string) => string }) {
  const labels = Object.fromEntries(Object.entries(optionalColumns).map(([id, key]) => [id, t(key)]))
  return <TableColumnVisibility table={table} labels={labels} />
}

export function LogPayload({
  title, value, rawValue, loading, copyLabel, copyFailed,
}: {
  title: string
  value: string
  rawValue?: string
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
          onClick={() => void copyToClipboard(rawValue ?? value).catch(() => toast.error(copyFailed))}>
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

type LogInsightsProps = {
  records: OperationRecordSummary[]
  total: number
  statusLabels: Record<string, string>
  typeLabels: Record<string, string>
  t: (key: string, options?: Record<string, unknown>) => string
}

const toneClasses: Record<string, string> = {
  positive: "text-positive",
  negative: "text-negative",
  warning: "text-warning",
  info: "text-info",
  neutral: "text-muted-foreground",
}

function statusTone(status: OperationRecordStatus) {
  if (status === "success") return "positive"
  if (status === "failure" || status === "timeout") return "negative"
  if (status === "warning" || status === "partial") return "warning"
  if (status === "running" || status === "pending") return "info"
  return "neutral"
}

function Metric({ label, value, detail, icon: Icon, tone = "neutral" }: {
  label: string
  value: string
  detail?: string
  icon: typeof ListChecks
  tone?: string
}) {
  return (
    <div className="min-w-0 rounded-lg border border-divider/80 bg-card px-3 py-3">
      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <Icon aria-hidden="true" className={cn("size-4", toneClasses[tone])} />
        <span className="truncate">{label}</span>
      </div>
      <div className="mt-2 flex items-baseline gap-2">
        <span className="text-xl font-semibold tabular-nums tracking-tight">{value}</span>
        {detail ? <span className="truncate text-xs text-muted-foreground">{detail}</span> : null}
      </div>
    </div>
  )
}

/** A compact overview of the current result set. It intentionally uses the same records as the table. */
export function LogInsights({ records, total, statusLabels, typeLabels, t }: LogInsightsProps) {
  const successful = records.filter(record => record.status === "success").length
  const failed = records.filter(record => record.status === "failure" || record.status === "timeout").length
  const attention = records.filter(record => record.status === "warning" || record.status === "partial").length
  const running = records.filter(record => record.status === "running" || record.status === "pending").length
  const servers = new Set(records.map(record => record.server_id).filter(Boolean)).size
  const traffic = records.reduce((sum, record) => sum + record.bytes_processed, 0)
  const duration = records.length ? records.reduce((sum, record) => sum + record.duration_ms, 0) / records.length : 0
  const successRate = records.length ? Math.round((successful / records.length) * 100) : 0
  const statusCounts = records.reduce<Record<string, number>>((result, record) => {
    result[record.status] = (result[record.status] ?? 0) + 1
    return result
  }, {})
  const typeCounts = records.reduce<Record<string, number>>((result, record) => {
    result[record.type] = (result[record.type] ?? 0) + 1
    return result
  }, {})
  const serverCounts = records.reduce<Record<string, number>>((result, record) => {
    const label = record.server_name || t("localWorkspace")
    result[label] = (result[label] ?? 0) + 1
    return result
  }, {})
  const serverRanking = Object.entries(serverCounts).sort((a, b) => b[1] - a[1]).slice(0, 5)
  const maxServerCount = Math.max(1, ...serverRanking.map(([, count]) => count))
  const trend = records.slice().reverse().slice(-10)
  const maxDuration = Math.max(1, ...trend.map(record => record.duration_ms))

  return (
    <section aria-label={t("overviewTitle")} className="space-y-3">
      <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6">
        <Metric label={t("metricOperations")} value={String(total)} detail={t("metricCurrentPage", { count: records.length })} icon={ListChecks} />
        <Metric label={t("metricSuccessRate")} value={`${successRate}%`} detail={t("metricSuccessCount", { count: successful })} icon={CheckCircle2} tone="positive" />
        <Metric label={t("metricAttention")} value={String(failed + attention)} detail={t("metricFailureWarning", { failure: failed, warning: attention })} icon={AlertTriangle} tone={failed ? "negative" : "warning"} />
        <Metric label={t("metricRunning")} value={String(running)} detail={running ? t("metricInProgress") : t("metricNoRunning")} icon={PlayCircle} tone="info" />
        <Metric label={t("metricServers")} value={String(servers)} detail={t("metricAffectedServers")} icon={Server} />
        <Metric label={t("metricTraffic")} value={formatLogBytes(traffic)} detail={duration ? t("metricAverageDuration", { duration: formatLogDuration(duration) }) : undefined} icon={HardDrive} />
      </div>

      <div className="grid gap-3 xl:grid-cols-[1.1fr_1fr_1fr]">
        <Card className="min-w-0 gap-3 border-divider/80 py-4">
          <CardHeader className="px-4 pb-0">
            <CardTitle className="flex items-center gap-2 text-sm"><TrendingUp className="size-4 text-muted-foreground" />{t("trendTitle")}</CardTitle>
          </CardHeader>
          <CardContent className="px-4">
            {trend.length ? <div className="flex h-28 items-end gap-1.5" aria-label={t("trendTitle")}>
              {trend.map(record => {
                const height = Math.max(8, Math.round((record.duration_ms / maxDuration) * 100))
                return <div key={record.id} className="group flex h-full min-w-0 flex-1 flex-col justify-end gap-1" title={`${record.title} · ${formatLogDuration(record.duration_ms)}`}>
                  <div className={cn("min-h-1.5 rounded-sm bg-info/70 transition-colors group-hover:bg-info", statusTone(record.status) === "negative" && "bg-negative/70 group-hover:bg-negative", statusTone(record.status) === "warning" && "bg-warning/70 group-hover:bg-warning")} style={{ height: `${height}%` }} />
                </div>
              })}
            </div> : <div className="flex h-28 items-center justify-center text-sm text-muted-foreground">{t("empty")}</div>}
            <div className="mt-2 flex items-center justify-between text-[11px] text-muted-foreground"><span>{t("trendOldest")}</span><span>{t("trendLatest")}</span></div>
          </CardContent>
        </Card>

        <Card className="min-w-0 gap-3 border-divider/80 py-4">
          <CardHeader className="px-4 pb-0"><CardTitle className="flex items-center gap-2 text-sm"><Server className="size-4 text-muted-foreground" />{t("serverActivityTitle")}</CardTitle></CardHeader>
          <CardContent className="space-y-3 px-4">
            {serverRanking.length ? serverRanking.map(([name, count]) => <div key={name} className="space-y-1">
              <div className="flex items-center justify-between gap-2 text-xs"><span className="truncate" title={name}>{name}</span><span className="tabular-nums text-muted-foreground">{count}</span></div>
              <div className="h-1.5 overflow-hidden rounded-full bg-surface-hover"><div className="h-full rounded-full bg-info/70" style={{ width: `${Math.round((count / maxServerCount) * 100)}%` }} /></div>
            </div>) : <div className="py-5 text-center text-sm text-muted-foreground">{t("empty")}</div>}
          </CardContent>
        </Card>

        <Card className="min-w-0 gap-3 border-divider/80 py-4">
          <CardHeader className="px-4 pb-0"><CardTitle className="flex items-center gap-2 text-sm"><Clock3 className="size-4 text-muted-foreground" />{t("distributionTitle")}</CardTitle></CardHeader>
          <CardContent className="space-y-3 px-4">
            {Object.entries(statusCounts).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([status, count]) => <div key={status} className="flex items-center justify-between gap-3 text-xs">
              <span className={cn("truncate", toneClasses[statusTone(status as OperationRecordStatus)])}>{statusLabels[status] ?? status}</span><span className="tabular-nums text-muted-foreground">{count}</span>
            </div>)}
            <div className="border-t border-divider pt-2">
              {Object.entries(typeCounts).sort((a, b) => b[1] - a[1]).map(([type, count]) => <div key={type} className="flex items-center justify-between gap-3 py-0.5 text-xs"><span className="truncate text-muted-foreground">{typeLabels[type] ?? type}</span><span className="tabular-nums text-muted-foreground">{count}</span></div>)}
            </div>
          </CardContent>
        </Card>
      </div>

    </section>
  )
}
