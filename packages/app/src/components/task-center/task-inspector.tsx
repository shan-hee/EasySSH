import type { ReactNode } from "react"
import { toast } from "sonner"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import type { TFunction } from "i18next"
import {
  AlertCircle,
  Check,
  CircleStop,
  Copy,
  Download,
  Loader2,
  PanelRightClose,
  RefreshCw,
  RotateCcw,
} from "lucide-react"

import { ExecutionResult } from "@/components/task-center/execution-result"
import type { TaskEvent, TaskRun } from "@/components/task-center/task-center-contracts"
import { formatTaskTypeLabel } from "@/components/task-center/task-labels"
import {
  formatRunDuration,
  formatTaskResourcePreview,
  isTaskActive,
  TaskStatusPill,
  taskStageLabel,
  triggerTypeLabel,
  TaskTypeAvatar,
} from "@/components/task-center/task-visuals"
import { Button } from "@/components/ui/button"
import { Disclosure } from "@/components/ui/disclosure"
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
  onRefresh?: () => void
  refreshing?: boolean
  refreshError?: string
  onClose?: () => void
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
  refreshing,
  refreshError,
  onClose,
  t,
  formatTimestamp,
}: TaskInspectorProps) {
  const { isCopied: copiedId, copyToClipboard } = useCopyToClipboard({ copiedDuration: 1500 })
  const active = isTaskActive(run.status)
  const duration = active ? "" : formatRunDuration(run.started_at, run.finished_at)
  const title = run.title.trim() || formatTaskTypeLabel(run.task_type, t)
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
            <h2 className={cn("min-w-0 text-sm font-semibold leading-snug text-foreground [overflow-wrap:anywhere]", fullTitle && "line-clamp-2")} title={fullTitle ? title : undefined}>
              {title}
            </h2>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
              <TaskStatusPill status={run.status} t={t} compact />
              {resource !== "—" && resource !== title && <span className="max-w-full truncate" title={resource}>{resource}</span>}
              <span>{triggerTypeLabel(run.trigger_type, t)}</span>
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
            {onRefresh ? (
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7 text-muted-foreground"
                disabled={refreshing}
                title={t("refresh")}
                aria-label={t("refresh")}
                onClick={onRefresh}
              >
                <RefreshCw className={cn("size-3.5", refreshing && "animate-spin")} />
              </Button>
            ) : null}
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
                {run.progress}%
              </span>
            </div>
            <Progress aria-label={t("detailProgress")} value={run.progress} className="mt-1.5 h-1.5" />
          </div>
        ) : null}
      </div>

      {/* 中间可滚动检查区 */}
      <div className="scrollbar-custom min-h-0 min-w-0 grow basis-0 space-y-5 overflow-y-auto px-4 pt-2.5 pb-4 [overflow-wrap:anywhere] sm:px-5">
        {refreshError && <p role="alert" className="text-sm text-negative">{refreshError}</p>}
        {fullTitle && (
          <div className="relative rounded-md border border-divider bg-muted/40">
            <div className="flex items-center justify-between gap-2 border-b border-divider px-3 py-1.5 text-[11px] font-medium text-muted-foreground">
              <span>{t("fullTaskName")}</span>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-6 text-muted-foreground"
                title={t("copyOutput", { defaultValue: "复制" })}
                aria-label={t("fullTaskName")}
                onClick={() => void copyToClipboard(run.title).then(() => toast.success(t("copied", { defaultValue: "已复制" }))).catch(() => toast.error(t("copyFailed")))}
              >
                <Copy className="size-3" />
              </Button>
            </div>
            <pre tabIndex={0} className="scrollbar-custom max-h-36 overflow-auto whitespace-pre-wrap break-words px-3 py-2 font-mono text-xs leading-5 [font-variant-ligatures:none]">{run.title}</pre>
          </div>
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
          <MetaTile label={t("detailDuration")}>
            <span className="tabular-nums">{duration || "—"}</span>
          </MetaTile>
          <MetaTile label={hasBytes ? t("detailTransferBytes") : `${t("detailSucceeded")} / ${t("detailFailed")}`}>
            {hasBytes ? (
              <span className="tabular-nums">
                {run.bytes_total > 0
                  ? `${formatBytesString(run.bytes_processed)} / ${formatBytesString(run.bytes_total)}`
                  : formatBytesString(run.bytes_processed)}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 tabular-nums">
                <span className="text-positive">{run.success_count}</span>
                <span className="text-muted-foreground/60">/</span>
                <span className={run.failure_count > 0 ? "text-negative" : "text-muted-foreground"}>
                  {run.failure_count}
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
                      ? "bg-negative ring-negative/20"
                      : event.level === "warning"
                        ? "bg-caution ring-caution/20"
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
                              ? "text-negative"
                              : event.level === "warning"
                                ? "text-caution"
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
                        <Disclosure className="mt-1.5" summary={t("eventDataToggle")}>
                          <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded-md bg-surface-hover p-2.5 font-mono text-xs leading-relaxed [font-variant-ligatures:none]">
                            {formatPrettyJson(event.data_json)}
                          </pre>
                        </Disclosure>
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
      </div>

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
