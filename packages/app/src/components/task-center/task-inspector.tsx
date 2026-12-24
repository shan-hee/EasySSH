import { RollingNumber } from "@/components/motion/rolling-number"
import { ListScroll } from "@/components/ui/scroll-area"
import { useState, type ReactNode } from "react"
import { toast } from "sonner"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import type { TFunction } from "i18next"
import {
  AlertCircle,
  Check,
  ChevronRight,
  CircleStop,
  Copy,
  Download,
  FileCode2,
  History,
  Loader2,
  PanelRightClose,
  PauseCircle,
  PlayCircle,
  RotateCcw,
  Sparkles,
  Terminal,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { FileSnapshotRestoreDialog } from "@/components/ai-mcp/file-snapshot-restore-dialog"
import {
  toggleOperationPaused,
  useAIMCPPreviewStore,
} from "@/lib/ai-mcp-preview"

import { ExecutionResult } from "@/components/task-center/execution-result"
import type { TaskEvent, TaskRun } from "@/components/task-center/task-center-contracts"
import { formatTaskTypeLabel } from "@/components/task-center/task-labels"
import {
  formatRunDuration,
  formatTaskListTitle,
  formatTaskResourcePreview,
  isTaskActive,
  TaskStatusPill,
  taskStageLabel,
  triggerTypeLabel,
  TaskTypeAvatar,
} from "@/components/task-center/task-visuals"
import { RefreshButton } from "@/components/ui/refresh-button"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { formatBytesString } from "@/lib/format-utils"
import { cn } from "@/lib/utils"

export interface TaskInspectorProps {
  run: TaskRun
  events: TaskEvent[]
  moreEvents?: boolean
  loadingEvents?: boolean
  loadMore: () => void
  pendingAction?: "cancel" | "retry"
  downloadingArtifact?: boolean
  onDownloadArtifact?: () => void
  onAction: (action: "cancel" | "retry", run: TaskRun) => void
  onRefresh?: () => Promise<unknown>
  refreshError?: string
  onClose?: () => void
  onNavigatePath?: (path: string) => void
  onAnalyzeTask?: (run: TaskRun) => void
  t: TFunction
  formatTimestamp: (value: string | undefined) => string
}

export function TaskInspector({
  run,
  events,
  moreEvents,
  loadingEvents,
  loadMore,
  pendingAction,
  downloadingArtifact,
  onDownloadArtifact,
  onAction,
  onRefresh,
  refreshError,
  onClose,
  onNavigatePath,
  onAnalyzeTask,
  t,
  formatTimestamp,
}: TaskInspectorProps) {
  const { isCopied: copiedId, copyToClipboard } = useCopyToClipboard({ copiedDuration: 1500 })
  const { isCopied: copiedText, copyToClipboard: copyText } = useCopyToClipboard({ copiedDuration: 1500 })
  const previewStore = useAIMCPPreviewStore()
  const [snapshotOpen, setSnapshotOpen] = useState(false)
  const overlay = previewStore.task_overlays[run.id]
  const operationId = overlay?.operation_id ?? run.operation_id ?? undefined
  const reasonText = overlay?.reason ?? run.reason ?? undefined
  const isOperationPaused = Boolean(operationId && previewStore.paused_operations[operationId])
  const linkedSnapshot = previewStore.file_snapshots.find(
    (s) => s.task_id === run.id || (run.server_id && s.server_id === run.server_id),
  )
  const isAbnormal = ["failed", "partial_success", "timeout", "unknown"].includes(run.status)
  const executionText = run.execution_text
  const active = isTaskActive(run.status)
  const duration = active ? "" : formatRunDuration(run.started_at, run.finished_at)
  const generatedCommand = run.trigger_type === "api" && run.task_type === "command" && run.title.startsWith("MCP: ")
  const title = generatedCommand && executionText
    ? t("commandHeading")
    : generatedCommand ? formatTaskListTitle(run, t) : run.title.trim() || formatTaskTypeLabel(run.task_type, t)
  const fullTitle = title.length > 72 || title.includes("\n")
  const description = run.description?.trim()
  const resource = formatTaskResourcePreview(run, t)
  const stage = taskStageLabel(run, t)
  const hasBytes = run.bytes_total > 0 || run.bytes_processed > 0
  const canCancel = run.cancelable && (run.status === "queued" || run.status === "running")
  const canRetry = run.retryable && ["failed", "partial_success", "canceled", "timeout"].includes(run.status)
  const hasFooterActions = Boolean(onDownloadArtifact || canCancel || canRetry)

  const handleCopyId = () => {
    void copyToClipboard(run.id).catch(() => toast.error(t("copyFailed")))
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-background">
      {/* 顶部固定头：类型图标 + 标题/资源 + 状态 + 实时进度条 */}
      <div className="shrink-0 px-4 pt-2.5 pb-2 sm:px-5">
        <div className="flex items-start gap-3">
          <TaskTypeAvatar taskType={run.task_type} active={active} size="lg" />
          <div className="min-w-0 flex-1">
            <h2 className={cn("workspace-section-heading min-w-0 text-foreground [overflow-wrap:anywhere]", fullTitle && "line-clamp-2")} title={fullTitle ? title : undefined}>
              {title}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <TaskStatusPill status={run.status} t={t} compact />
              {resource !== "—" && resource !== title && <span className="max-w-full truncate" title={resource}>{resource}</span>}
              <span>{run.client_name ? `MCP · ${run.client_name}` : triggerTypeLabel(run.trigger_type, t)}</span>
              <button
                type="button"
                onClick={handleCopyId}
                title={t("copyTaskId")}
                aria-label={t("copyTaskId")}
                className="inline-flex items-center gap-1 rounded px-1 py-0.5 font-mono text-xs text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
              >
                <span>{run.id.slice(0, 8)}</span>
                {copiedId ? <Check className="size-3 text-positive" /> : <Copy className="size-2.5" />}
              </button>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {onRefresh && (
              <RefreshButton label={t("refresh")} onRefresh={onRefresh}
                className="size-7 text-muted-foreground [&_svg]:size-3.5" />
            )}
            {onClose ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground"
                title={t("inspectorClose")}
                aria-label={t("inspectorClose")}
                onClick={onClose}
              >
                <PanelRightClose className="size-4" />
              </Button>
            ) : null}
          </div>
        </div>

        {active ? (
          <div className="mt-3">
            <div className="flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-muted-foreground">{stage ?? t("detailProgress")}</span>
              <span className="shrink-0 font-mono text-xs font-medium tabular-nums text-muted-foreground">
                <RollingNumber value={run.progress} />%
              </span>
            </div>
            <Progress aria-label={t("detailProgress")} value={run.progress} className="mt-1.5 h-1.5" />
          </div>
        ) : null}
      </div>

      {/* 中间可滚动检查区 */}
      <ListScroll className="flex-1" contentClassName="space-y-6 px-4 pt-2.5 pb-4 [overflow-wrap:anywhere] sm:px-5">
        {refreshError && <p role="alert" className="text-sm text-negative">{refreshError}</p>}

        {/* 操作原因与人工接管快捷栏 (#45 #50 #51 #52 #72 #87) */}
        <div className="space-y-2">
          {reasonText ? (
            <div className="rounded-md border border-divider bg-muted/25 px-3 py-2 text-xs">
              <span className="font-medium text-muted-foreground">{t("aiOps.reasonLabel")}: </span>
              <span className="text-foreground">{reasonText}</span>
            </div>
          ) : null}
          <div className="flex flex-wrap items-center gap-1.5">
            {run.server_id && onNavigatePath ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={() => onNavigatePath(`/dashboard/terminal?serverId=${encodeURIComponent(run.server_id!)}`)}
              >
                <Terminal className="size-3.5" />
                {t("aiOps.openTerminalHandoff")}
              </Button>
            ) : null}
            {operationId ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={() => {
                  const next = toggleOperationPaused(operationId)
                  toast.info(t(next ? "aiOps.operationPaused" : "aiOps.operationResumed"))
                }}
              >
                {isOperationPaused ? <PlayCircle className="size-3.5" /> : <PauseCircle className="size-3.5" />}
                {t(isOperationPaused ? "aiOps.resumeOperation" : "aiOps.pauseOperation")}
              </Button>
            ) : null}
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 gap-1 text-xs"
              onClick={() => setSnapshotOpen(true)}
            >
              <History className="size-3.5" />
              {t("aiOps.fileSnapshots")}
              {linkedSnapshot ? (
                <Badge variant="secondary" className="ml-0.5 h-4 px-1 text-[10px]">
                  {previewStore.file_snapshots.length}
                </Badge>
              ) : null}
            </Button>
            {executionText && run.status === "succeeded" ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={() => {
                  toast.success(t("aiOps.savedAsScriptDraft"))
                  onNavigatePath?.("/dashboard/scripts")
                }}
              >
                <FileCode2 className="size-3.5" />
                {t("aiOps.saveAsScriptDraft")}
              </Button>
            ) : null}
            {isAbnormal && onAnalyzeTask ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                className="h-7 gap-1 text-xs"
                onClick={() => onAnalyzeTask(run)}
              >
                <Sparkles className="size-3.5" />
                {t("aiOps.analyzeWithAI")}
              </Button>
            ) : null}
          </div>
        </div>
        {executionText && (
          <section className="min-w-0">
            <div className="mb-1 flex items-center justify-between">
              <h3 className="text-sm font-medium">{t("executionText")}</h3>
              <Button variant="ghost" size="icon-sm" aria-label={t("copyExecution")} title={t("copyExecution")}
                onClick={() => void copyText(executionText).catch(() => toast.error(t("copyFailed")))}>
                {copiedText ? <Check /> : <Copy />}
              </Button>
            </div>
            <pre tabIndex={0} className="scrollbar-custom max-h-60 overflow-auto rounded-md bg-surface-hover p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:normal]">{executionText}</pre>
          </section>
        )}
        {fullTitle && title !== executionText && (
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ChevronRight className="size-3.5 group-open:rotate-90" />{t("fullTaskName")}</summary>
            <pre tabIndex={0} className="mt-2 max-h-44 overflow-auto whitespace-pre-wrap rounded-md bg-surface-hover p-2.5 font-mono text-xs [overflow-wrap:anywhere]">{run.title}</pre>
          </details>
        )}
        {description && description.replace(/\s+/g, " ") !== title.replace(/\s+/g, " ") && (
          <p className="text-xs leading-relaxed text-muted-foreground">{description}</p>
        )}

        {run.status !== "succeeded" && run.error_message ? (
          <div className="flex items-start gap-2.5 rounded-md bg-destructive/[0.06] px-3.5 py-2.5 text-xs text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <div className="min-w-0 flex-1 space-y-1">
              {run.error_code ? (
                <div className="font-mono text-xs font-semibold uppercase tracking-wide opacity-85">
                  {run.error_code}
                </div>
              ) : null}
              <p className="break-words leading-5">{run.error_message}</p>
            </div>
          </div>
        ) : null}

        {/* 核心运行事实：不把最后一次活动阶段当作最终状态。 */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-4 sm:grid-cols-3">
          <MetaTile label={t("detailType")}>{formatTaskTypeLabel(run.task_type, t)}</MetaTile>
          {run.client_name && (
            <MetaTile label={t("detailClient")}>MCP · {run.client_name}</MetaTile>
          )}
          <MetaTile label={t("detailDuration")}>
            <span className="tabular-nums">{duration || "—"}</span>
          </MetaTile>
          <MetaTile label={hasBytes ? t("detailTransferBytes") : `${t("detailSucceeded")} / ${t("detailFailed")}`}>
            {hasBytes ? (
              <span className="tabular-nums">
                <RollingNumber value={formatBytesString(run.bytes_processed)} />
                {run.bytes_total > 0 && ` / ${formatBytesString(run.bytes_total)}`}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <span className="text-positive"><RollingNumber value={run.success_count} /></span>
                <span className="text-muted-foreground/60">/</span>
                <span className={run.failure_count > 0 ? "text-destructive" : "text-muted-foreground"}>
                  <RollingNumber value={run.failure_count} />
                </span>
              </span>
            )}
          </MetaTile>
          <MetaTile label={t("detailStartedAt")}>
            <time dateTime={run.started_at} className="whitespace-nowrap text-xs tabular-nums">{formatTimestamp(run.started_at)}</time>
          </MetaTile>
          <MetaTile label={t("detailFinishedAt")}>
            <time dateTime={active ? undefined : run.finished_at} className="whitespace-nowrap text-xs tabular-nums">{active ? "—" : formatTimestamp(run.finished_at)}</time>
          </MetaTile>
          {run.attempt > 1 && (
            <MetaTile label={t("detailAttempt")}>{t("attemptValue", { count: run.attempt })}</MetaTile>
          )}
        </div>

        {/* 结构化主机/文件执行结果 */}
        <ExecutionResult raw={run.result_json} />

        {/* 竖向执行事件时间轴 */}
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-sm font-semibold">
              {t("timelineTitle")}
            </h3>
            <span className=" text-xs font-medium tabular-nums text-muted-foreground">
              {events.length}
            </span>
          </div>

          {events.length === 0 ? (
            <div className="py-3 text-xs text-muted-foreground">
              {t("eventsEmpty")}
            </div>
          ) : (
            <div className="px-1 py-1">
              <ol className="relative ml-2 space-y-3 border-l border-divider pl-4">
                {events.map((event) => {
                  const dotClass =
                    event.level === "error"
                      ? "bg-destructive ring-destructive/20"
                      : event.level === "warning"
                        ? "bg-amber-500 ring-amber-500/20"
                        : "bg-muted-foreground/50 ring-muted-foreground/15"
                  return (
                    <li key={event.id} className="relative text-xs">
                      <span
                        className={cn(
                          "absolute -left-[21px] top-1.5 size-2 rounded-full ring-4",
                          dotClass,
                        )}
                      />
                      <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                        <span
                          className={cn(
                            "text-xs font-medium",
                            event.level === "error"
                              ? "text-destructive"
                              : event.level === "warning"
                                ? "text-amber-600 dark:text-amber-400"
                                : "text-muted-foreground",
                          )}
                        >
                          {t(event.level === "error" ? "eventLevelError" : event.level === "warning" ? "eventLevelWarning" : event.level === "info" ? "eventLevelInfo" : "eventLevelOther")}
                        </span>
                        <time dateTime={event.created_at} className="whitespace-nowrap text-xs tabular-nums text-muted-foreground">
                          {formatTimestamp(event.created_at)}
                        </time>
                      </div>
                      <p className="mt-0.5 break-words leading-5 text-foreground/90">{event.message}</p>
                      {event.data_json ? (
                        <details className="mt-1.5">
                          <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                            {t("eventDataToggle")}
                          </summary>
                          <pre className="mt-1.5 max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-hover p-2.5 font-mono text-xs leading-relaxed">
                            {formatPrettyJson(event.data_json)}
                          </pre>
                        </details>
                      ) : null}
                    </li>
                  )
                })}
              </ol>
              {moreEvents ? (
                <div className="mt-4 flex justify-center">
                  <Button variant="ghost" size="sm" className="h-7 text-xs" disabled={loadingEvents} onClick={loadMore}>
                    {loadingEvents ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
                    {t("loadMoreEvents")}
                  </Button>
                </div>
              ) : null}
            </div>
          )}
        </section>
      </ListScroll>

      {/* 底部吸底操作栏 */}
      {hasFooterActions ? (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-divider px-4 py-2.5 sm:px-5">
          <div className="text-xs text-muted-foreground tabular-nums">
            {formatTimestamp(run.created_at)}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onDownloadArtifact ? (
              <Button variant="outline" size="sm" disabled={downloadingArtifact} onClick={onDownloadArtifact}>
                {downloadingArtifact ? <Loader2 className="size-3.5 animate-spin" /> : <Download className="size-3.5" />}
                {t("downloadArtifact")}
              </Button>
            ) : null}
            {canCancel ? (
              <Button
                variant="outline"
                size="sm"
                className="border-destructive/30 text-destructive hover:bg-destructive/10 hover:text-destructive"
                disabled={Boolean(pendingAction)}
                onClick={() => onAction("cancel", run)}
              >
                {pendingAction === "cancel" ? <Loader2 className="size-3.5 animate-spin" /> : <CircleStop className="size-3.5" />}
                {t("cancelTask")}
              </Button>
            ) : null}
            {canRetry ? (
              <Button size="sm" disabled={Boolean(pendingAction)} onClick={() => onAction("retry", run)}>
                {pendingAction === "retry" ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                {t("retryTask")}
              </Button>
            ) : null}
          </div>
        </div>
      ) : null}
      <FileSnapshotRestoreDialog
        open={snapshotOpen}
        onOpenChange={setSnapshotOpen}
        initialSnapshotId={linkedSnapshot?.id ?? null}
      />
    </div>
  )
}

function MetaTile({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="min-w-0">
      <div className="truncate text-xs text-muted-foreground">{label}</div>
      <div className="mt-1 break-words text-sm font-medium text-foreground">{children}</div>
    </div>
  )
}

function formatPrettyJson(raw: string): string {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2)
  } catch {
    return raw
  }
}
