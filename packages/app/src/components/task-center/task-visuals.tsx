import type { TFunction } from "i18next"
import {
  ArrowLeftRight,
  Clock3,
  Container,
  Cpu,
  Download,
  FileCode2,
  FolderCog,
  Layers,
  Loader2,
  Settings2,
  Terminal,
  Trash2,
  Upload,
  User,
} from "lucide-react"
import type { TaskRun, TaskRunStatus } from "@/components/task-center/task-center-contracts"
import { formatInTimezone } from "@/utils/datetime"
import { cn } from "@/lib/utils"

export const ACTIVE_STATUSES: TaskRunStatus[] = ["queued", "running", "canceling"]
export const ATTENTION_STATUSES: TaskRunStatus[] = ["failed", "partial_success", "timeout", "unknown"]
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export const statusLabelKeys: Record<TaskRunStatus, string> = {
  queued: "statusQueued",
  running: "statusRunning",
  succeeded: "statusSucceeded",
  failed: "statusFailed",
  partial_success: "statusPartial",
  canceling: "statusCanceling",
  canceled: "statusCanceled",
  timeout: "statusTimeout",
  unknown: "statusUnknown",
}

export function isTaskActive(status: TaskRunStatus): boolean {
  return status === "queued" || status === "running" || status === "canceling"
}

export function isTaskAttention(status: TaskRunStatus): boolean {
  return status === "failed" || status === "partial_success" || status === "timeout" || status === "unknown"
}

export function triggerTypeLabel(type: TaskRun["trigger_type"], t: TFunction): string {
  return t(({
    manual: "triggerManual",
    scheduled: "triggerScheduled",
    system: "triggerSystem",
    api: "triggerApi",
  } as const)[type])
}

export function formatTaskResourcePreview(run: Pick<TaskRun, "resource" | "server_name">, t: TFunction): string {
  const resource = run.resource?.trim()
  if (!resource) return run.server_name || "—"
  const parts = resource.split(",").map((item) => item.trim()).filter(Boolean)
  if (parts.length > 0 && parts.every((part) => UUID_PATTERN.test(part))) {
    if (parts.length === 1 && run.server_name) return run.server_name
    return t("targetServersCount", { count: parts.length })
  }
  if (run.server_name && !resource.includes(run.server_name)) {
    return `${run.server_name} · ${resource}`
  }
  return resource
}

export function formatTaskDate(value: string | undefined, locale: "zh-CN" | "en-US", timezone: string): string {
  if (!value) return "—"
  return formatInTimezone(
    value,
    { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" },
    locale,
    timezone,
  )
}

export function formatTaskShortTime(value: string | undefined, locale: "zh-CN" | "en-US", timezone: string): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  const now = new Date()
  const sameDay =
    date.getFullYear() === now.getFullYear() &&
    date.getMonth() === now.getMonth() &&
    date.getDate() === now.getDate()
  return formatInTimezone(
    value,
    sameDay
      ? { year: undefined, month: undefined, day: undefined, hour: "2-digit", minute: "2-digit", second: "2-digit" }
      : { year: undefined, month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: undefined },
    locale,
    timezone,
  )
}

export function formatRunDuration(startedAt?: string, finishedAt?: string): string {
  if (!startedAt || !finishedAt) return ""
  const start = new Date(startedAt).getTime()
  const end = new Date(finishedAt).getTime()
  if (Number.isNaN(start) || Number.isNaN(end) || end < start) return ""
  return formatDurationMs(end - start)
}

export function formatDurationMs(ms: number): string {
  if (!Number.isFinite(ms) || ms < 0) return ""
  if (ms < 1000) return `${ms}ms`
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)}s`
  const mins = Math.floor(ms / 60_000)
  const secs = Math.floor((ms % 60_000) / 1000)
  if (mins >= 60) return `${Math.floor(mins / 60)}h ${mins % 60}m`
  return `${mins}m ${secs}s`
}

export function TaskTypeAvatar({
  taskType,
  active = false,
  size = "md",
}: {
  taskType: string
  active?: boolean
  size?: "sm" | "md" | "lg"
}) {
  const Icon = resolveTaskTypeVisual(taskType)
  return (
    <span aria-hidden className={cn("mt-0.5 flex shrink-0 justify-center", active ? "text-foreground" : "text-muted-foreground")}>
      <Icon className={size === "lg" ? "size-5" : size === "sm" ? "size-3.5" : "size-4"} />
    </span>
  )
}

function resolveTaskTypeVisual(taskType: string) {
  switch (taskType) {
    case "command":
    case "command_execute":
      return Terminal
    case "script":
      return FileCode2
    case "sftp_upload":
      return Upload
    case "sftp_download":
      return Download
    case "sftp_transfer":
      return ArrowLeftRight
    case "sftp_recursive_delete":
    case "sftp_delete_file":
    case "sftp_batch_delete":
      return Trash2
    case "sftp_mkdir":
    case "sftp_rename":
    case "sftp_chmod":
    case "sftp_write":
      return FolderCog
    default:
      if (taskType.startsWith("docker_")) {
        return Container
      }
      return Layers
  }
}

export function TaskStatusPill({
  status,
  t,
  compact = false,
}: {
  status: TaskRunStatus
  t: TFunction
  compact?: boolean
}) {
  const busy = status === "running" || status === "canceling"
  return (
    <span className={cn(
      "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap text-xs font-medium",
      compact ? "h-5" : "h-6",
      status === "succeeded" && "text-positive",
      (status === "failed" || status === "timeout") && "text-negative",
      (status === "unknown" || status === "partial_success" || status === "canceling") && "text-caution",
      (status === "queued" || status === "canceled") && "text-muted-foreground",
    )}>
      {busy ? <Loader2 className="size-3 animate-spin" /> : <span className="size-1.5 rounded-full bg-current" />}
      <span>{t(statusLabelKeys[status] ?? statusLabelKeys.unknown)}</span>
    </span>
  )
}

export function TaskTriggerChip({
  trigger,
  t,
  subtleManual = false,
}: {
  trigger: TaskRun["trigger_type"]
  t: TFunction
  subtleManual?: boolean
}) {
  if (subtleManual && trigger === "manual") return null
  const icons = { manual: User, scheduled: Clock3, api: Cpu, system: Settings2 }
  const Icon = icons[trigger] ?? Settings2
  return (
    <span className="inline-flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
      <Icon className="size-3" />
      <span>{triggerTypeLabel(trigger, t)}</span>
    </span>
  )
}
