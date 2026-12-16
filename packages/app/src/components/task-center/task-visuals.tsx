import type { TFunction } from "i18next"
import {
  ArrowLeftRight,
  Container,
  Download,
  FileCode2,
  FolderCog,
  Layers,
  Loader2,
  Terminal,
  Trash2,
  Upload,
} from "lucide-react"
import type { TaskRun, TaskRunStatus } from "@/components/task-center/task-center-contracts"
import { formatTaskTypeLabel } from "@/components/task-center/task-labels"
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
  } as const)[type] ?? "statusUnknown")
}

/** A stage adds detail only to a live status; historic payloads may retain
 * an earlier stage even after a successful or failed run has finished. */
export function taskStageLabel(run: Pick<TaskRun, "status" | "stage">, t: TFunction) {
  const { status, stage } = run
  if (status === "queued" && stage === "awaiting_input") return t("stageAwaitingInput")
  if ((status === "queued" || status === "running") && stage === "staging") return t("stageStaging")
  if (status !== "running") return undefined
  switch (stage) {
    case "transfer_to_remote": return t("stageUploading")
    case "download_from_remote": return t("stageDownloading")
    case "cleanup": return t("stageCleanup")
    default: return undefined // Generic, finished or unknown stage. Status already describes it.
  }
}

/** Hide only the known label inserted by the script launcher in the run list.
 * The inspector still exposes the original task title. */
export function formatTaskListTitle(run: Pick<TaskRun, "title" | "task_type" | "source_type" | "trigger_type">, t: TFunction) {
  const title = run.title.trim()
  if (!title) return formatTaskTypeLabel(run.task_type, t)
  if (run.task_type === "script" && run.trigger_type === "manual" &&
    (run.source_type === "batch_task" || run.source_type === "desktop_batch_task")) {
    const name = title.replace(/^(?:执行脚本|Run script):\s+/u, "")
    return name || title
  }
  return title
}

export function formatTaskResourcePreview(run: Pick<TaskRun, "resource" | "server_name">, t: TFunction): string {
  const resource = run.resource?.trim()
  const host = run.server_name?.trim()
  if (!resource) return host || "—"
  const parts = resource.split(",").map((item) => item.trim()).filter(Boolean)
  if (parts.length > 0 && parts.every((part) => UUID_PATTERN.test(part))) {
    if (parts.length === 1 && host) return host
    return t("targetServersCount", { count: parts.length })
  }
  if (host && !resource.toLowerCase().includes(host.toLowerCase())) {
    return `${host} · ${resource}`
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
  const dayFormat: Intl.DateTimeFormatOptions = { year: "numeric", month: "numeric", day: "numeric" }
  const sameDay = formatInTimezone(value, dayFormat, locale, timezone) ===
    formatInTimezone(now.toISOString(), dayFormat, locale, timezone)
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
