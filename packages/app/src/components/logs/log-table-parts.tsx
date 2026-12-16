import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import type * as React from "react"
import { useTranslation } from "react-i18next"
import { ArrowDown, ArrowUp, ArrowUpDown, RotateCw } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { formatBytesString } from "@/lib/format-utils"
import { useOptionalClientAuth } from "@/components/client-auth-provider"
import { useOptionalSystemConfig } from "@/contexts/system-config-context"
import { cn } from "@/lib/utils"

export interface LogSortState {
  sort_by: string
  sort_order: "asc" | "desc"
}

export const defaultLogSort: LogSortState = {
  sort_by: "created_at",
  sort_order: "desc",
}

export function nextLogSort(current: LogSortState, field: string): LogSortState {
  return current.sort_by === field
    ? { sort_by: field, sort_order: current.sort_order === "asc" ? "desc" : "asc" }
    : { sort_by: field, sort_order: "desc" }
}

export function formatLogTime(value?: string, locale?: string, timeZone?: string) {
  if (!value) return "—"
  const date = new Date(value)
  if (!Number.isFinite(date.getTime())) return "—"
  try {
    return date.toLocaleTimeString(locale, { hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23", timeZone })
  } catch {
    return date.toISOString().slice(11, 19) + " UTC"
  }
}

export function useLogClock() {
  const { i18n } = useTranslation("common")
  const auth = useOptionalClientAuth()
  const system = useOptionalSystemConfig()
  return {
    locale: i18n.language,
    // Keep the host clock when no account or system zone is configured.
    timeZone: auth?.user?.timezone || system?.config?.default_timezone || undefined,
  }
}

export function LogTimestamp({ value, inline }: { value?: string; inline?: boolean }) {
  const { locale, timeZone } = useLogClock()
  const date = value ? new Date(value) : undefined
  if (!date || !Number.isFinite(date.getTime())) return <>—</>
  // A malformed custom time zone must not prevent inspection of an audit record.
  try {
    const day = date.toLocaleDateString(locale, { year: "numeric", month: "2-digit", day: "2-digit", timeZone })
    const full = date.toLocaleString(locale, { timeZone, timeZoneName: "short" })
    return (
      <time dateTime={value} title={full} className="whitespace-nowrap text-xs tabular-nums">
        <span className={inline ? "mr-1" : "block text-muted-foreground"}>{day}</span>
        {formatLogTime(value, locale, timeZone)}
      </time>
    )
  } catch {
    return <time dateTime={value} className="break-words text-xs tabular-nums">{date.toISOString()}</time>
  }
}

export function formatLogDuration(milliseconds?: number) {
  if (milliseconds == null || !Number.isFinite(milliseconds) || milliseconds < 0) return "—"
  if (milliseconds < 1000) return `${milliseconds}ms`
  const seconds = Math.floor(milliseconds / 1000)
  if (seconds < 60) return `${(milliseconds / 1000).toFixed(1)}s`
  const minutes = Math.floor(seconds / 60)
  return minutes >= 60
    ? `${Math.floor(minutes / 60)}h ${minutes % 60}m`
    : `${minutes}m ${seconds % 60}s`
}

export function formatLogBytes(bytes: number) {
  return formatBytesString(bytes, 1)
}

export function downloadLogsJson(rows: unknown[], filePrefix: string) {
  const blob = new Blob([JSON.stringify(rows, null, 2)], { type: "application/json;charset=utf-8" })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = `${filePrefix}-${Date.now()}.json`
  a.click()
  URL.revokeObjectURL(url)
}

export function LogSortHeader({
  label,
  field,
  sort,
  onSort,
  align = "left",
}: {
  label: string
  field: string
  sort: LogSortState
  onSort: (field: string) => void
  align?: "left" | "right"
}) {
  const active = sort.sort_by === field
  const Icon = active ? (sort.sort_order === "asc" ? ArrowUp : ArrowDown) : ArrowUpDown

  return (
    <Button
      type="button"
      variant="ghost"
      size="sm"
      className={cn("h-7 max-w-full gap-1 px-0 text-xs font-medium has-[>svg]:px-0", active && "text-foreground")}
      onClick={() => onSort(field)}
    >
      {align === "right" && <Icon aria-hidden="true" className="size-3 text-muted-foreground" />}
      <span className="truncate">{label}</span>
      {align === "left" && <Icon aria-hidden="true" className="size-3 text-muted-foreground" />}
    </Button>
  )
}

export function LogDetailItem({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 [overflow-wrap:anywhere]">{value}</div>
    </div>
  )
}

/** 状态列：状态徽标，重试过的记录在右侧标出重试次数。 */
export function LogStatusCell({
  label,
  status,
  retries = 0,
  retryLabel,
}: {
  label: string
  status: string
  retries?: number
  retryLabel?: string
}) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <InlineStatusBadge label={label} status={status} />
      {retries > 0 ? (
        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs text-muted-foreground tabular-nums" title={retryLabel}>
          <RotateCw className="size-3" />
          {retries}
        </span>
      ) : null}
    </div>
  )
}

/** 进度列：上方为数据量（没有数据量时显示百分比），下方为细进度条，高度与状态徽标一致。 */
export function LogProgressCell({
  progress,
  bytesProcessed = 0,
  bytesTotal = 0,
  failed = false,
}: {
  progress: number
  bytesProcessed?: number
  bytesTotal?: number
  failed?: boolean
}) {
  const hasBytes = bytesTotal > 0 || bytesProcessed > 0
  if (!hasBytes && progress <= 0) return "—"
  const label = !hasBytes
    ? `${progress}%`
    : bytesTotal > 0
      ? `${formatLogBytes(bytesProcessed)} / ${formatLogBytes(bytesTotal)}`
      : formatLogBytes(bytesProcessed)

  return (
    <div className="flex h-5 w-full min-w-0 flex-col justify-center" title={`${progress}%`}>
      <span className="truncate text-xs leading-3.5 tabular-nums">{label}</span>
      <Progress
        aria-label={label}
        value={Math.max(0, Math.min(100, progress))}
        className="mt-0.5 h-1"
        indicatorClassName={failed ? "bg-negative" : undefined}
      />
    </div>
  )
}

/** 文件列：成功数 / 总数，有失败时以红色标出失败数。 */
export function LogFilesCell({
  total = 0,
  success = 0,
  failed = 0,
  failedLabel,
}: {
  total?: number
  success?: number
  failed?: number
  failedLabel?: string
}) {
  if (total <= 0 && success <= 0 && failed <= 0) return "—"
  return (
    <span className="whitespace-nowrap font-mono text-xs tabular-nums">
      {success}/{total}
      {failed > 0 ? (
        <span className="ml-1 text-negative" title={failedLabel}>✕{failed}</span>
      ) : null}
    </span>
  )
}
