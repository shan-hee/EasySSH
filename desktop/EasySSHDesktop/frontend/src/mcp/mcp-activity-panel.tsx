import { useEffect, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import {
  Activity,
  ArrowRight,
  CircleStop,
  ListChecks,
  Loader2,
} from "lucide-react"
import { toast, type AuditLog } from "@easyssh/app/desktop"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Progress } from "@easyssh/app/components/ui/progress"
import { SearchInput } from "@easyssh/app/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@easyssh/app/components/ui/select"
import { RefreshButton } from "@easyssh/app/components/ui/refresh-button"
import { InlineStatusBadge } from "@easyssh/app/components/ui/inline-status-badge"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@easyssh/app/components/ui/dialog"
import { RollingNumber } from "@easyssh/app/components/motion/rolling-number"
import { PageLoading } from "@easyssh/app/components/page-loading"
import { actionLabel } from "@easyssh/app/components/logs/action-label"
import { formatLogDuration, LogDetailItem, LogTimestamp } from "@easyssh/app/components/logs/log-table-parts"
import type { TaskRunSummary } from "@easyssh/app/components/task-center/task-center-contracts"
import { formatTaskTypeLabel } from "@easyssh/app/components/task-center/task-labels"
import {
  ACTIVE_STATUSES,
  ATTENTION_STATUSES,
  formatRunDuration,
  formatTaskListTitle,
  isTaskActive,
  TaskStatusPill,
  TaskTypeAvatar,
} from "@easyssh/app/components/task-center/task-visuals"
import { useConfirmDialog } from "@easyssh/app/hooks/use-confirm-dialog"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { createDesktopLogsApi } from "../adapters/desktop-logs-api"
import { createDesktopTaskCenterApi, subscribeDesktopTaskEvents } from "../adapters/desktop-task-center-api"
import type { DesktopMCPClient } from "../adapters/desktop-mcp-api"

type SubTab = "tasks" | "logs"
type ActivityStatusFilter = "all" | "active" | "failed"

function formatAuditStatusLabel(tLogs: (key: string) => string, status: string) {
  switch (status) {
    case "success":
      return tLogs("filterStatusSuccessLabel")
    case "failure":
      return tLogs("filterStatusFailureLabel")
    case "warning":
      return tLogs("filterStatusWarningLabel")
    case "pending":
      return tLogs("statusPending")
    case "running":
      return tLogs("statusRunning")
    case "partial":
      return tLogs("statusPartial")
    case "canceled":
      return tLogs("statusCanceled")
    case "timeout":
      return tLogs("statusTimeout")
    default:
      return tLogs("statusUnknown")
  }
}

export function MCPActivityPanel({
  clients,
  onOpenTask,
  onOpenActivityLogs,
}: {
  clients: DesktopMCPClient[]
  onOpenTask: (taskId?: string) => void
  onOpenActivityLogs: () => void
}) {
  const { t } = useTranslation("desktopMcp")
  const { t: tTask } = useTranslation("taskCenter")
  const { t: tLogs } = useTranslation("logsAudit")
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()

  const taskApi = useMemo(() => createDesktopTaskCenterApi(), [])
  const logsApi = useMemo(() => createDesktopLogsApi(), [])

  const [subTab, setSubTab] = useState<SubTab>("tasks")
  const [clientFilter, setClientFilter] = useState("all")
  const [statusFilter, setStatusFilter] = useState<ActivityStatusFilter>("all")
  const [keyword, setKeyword] = useState("")
  const [cancelingId, setCancelingId] = useState<string | null>(null)
  const [selectedLogId, setSelectedLogId] = useState<string | null>(null)

  const tasksQueryParams = useMemo(
    () => ({
      channel: "mcp" as const,
      trigger_type: ["api" as const],
      ...(clientFilter !== "all" ? { client_id: clientFilter } : {}),
      ...(statusFilter === "active"
        ? { status: [...ACTIVE_STATUSES] }
        : statusFilter === "failed"
          ? { status: [...ATTENTION_STATUSES] }
          : {}),
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      page: 1,
      page_size: 30,
    }),
    [clientFilter, keyword, statusFilter],
  )

  const tasksQuery = useQuery({
    queryKey: queryKeys.desktopMcp.tasks(tasksQueryParams),
    queryFn: () => taskApi.list(tasksQueryParams),
    enabled: subTab === "tasks",
    refetchInterval: 20_000,
  })

  const logsQueryParams = useMemo(
    () => ({
      channel: "mcp" as const,
      ...(clientFilter !== "all" ? { client_id: clientFilter } : {}),
      ...(statusFilter === "active"
        ? { status: ["pending", "running"] }
        : statusFilter === "failed"
          ? { status: ["failure", "timeout", "partial", "warning"] }
          : {}),
      ...(keyword.trim() ? { keyword: keyword.trim() } : {}),
      page: 1,
      page_size: 40,
    }),
    [keyword, clientFilter, statusFilter],
  )

  const logsQuery = useQuery({
    queryKey: queryKeys.desktopMcp.logs(logsQueryParams),
    queryFn: () => logsApi.list(logsQueryParams),
    enabled: subTab === "logs",
    refetchInterval: 20_000,
  })

  const logDetailQuery = useQuery({
    queryKey: queryKeys.logs.auditDetail(selectedLogId ?? "none"),
    queryFn: () => {
      if (!selectedLogId) throw new Error(tLogs("detailLoadFailed"))
      return logsApi.getById(selectedLogId)
    },
    enabled: selectedLogId !== null,
    staleTime: 0,
  })

  useEffect(() => {
    let timer: number | null = null
    const unsubscribe = subscribeDesktopTaskEvents((event) => {
      if (!event.type.startsWith("task.")) return
      if (timer !== null) return
      timer = window.setTimeout(() => {
        timer = null
        void queryClient.invalidateQueries({ queryKey: ["desktop-mcp", "tasks"] })
        void queryClient.invalidateQueries({ queryKey: ["desktop-mcp", "logs"] })
      }, 400)
    })
    return () => {
      unsubscribe()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [queryClient])

  const handleCancelTask = async (run: TaskRunSummary) => {
    if (
      cancelingId ||
      !(await confirm({
        title: tTask("cancelTask"),
        description: tTask("confirmCancel", { name: run.title || run.task_type }),
        confirmText: tTask("cancelTask"),
        variant: "destructive",
      }))
    ) {
      return
    }
    setCancelingId(run.id)
    try {
      await taskApi.cancel(run.id)
      toast.success(tTask("cancelRequested"))
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.taskCenter.root }),
        queryClient.invalidateQueries({ queryKey: ["desktop-mcp", "tasks"] }),
      ])
    } catch (error) {
      toast.error(getErrorMessage(error, tTask("cancelFailed")))
    } finally {
      setCancelingId(null)
    }
  }

  const runs = tasksQuery.data?.runs ?? []
  const logs = logsQuery.data?.logs ?? []
  const selectedLogSummary = logs.find((item) => item.id === selectedLogId) ?? null
  const selectedLog: AuditLog | null = logDetailQuery.data ?? (selectedLogSummary ? { ...selectedLogSummary, user_agent: "EasySSH" } : null)

  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col gap-3">
      {confirmDialog}

      {/* Toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="flex items-center gap-1" role="group">
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
            aria-pressed={subTab === "tasks"}
            onClick={() => setSubTab("tasks")}
          >
            <ListChecks className="size-3.5" />
            {t("activity.tasksSubtab")}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
            aria-pressed={subTab === "logs"}
            onClick={() => setSubTab("logs")}
          >
            <Activity className="size-3.5" />
            {t("activity.logsSubtab")}
          </Button>
        </div>

        <SearchInput
          className="h-8 flex-1 basis-48 sm:max-w-xs"
          value={keyword}
          placeholder={t("activity.searchPlaceholder")}
          aria-label={t("activity.searchPlaceholder")}
          onChange={(event) => setKeyword(event.target.value)}
        />

        <Select value={clientFilter} onValueChange={setClientFilter}>
          <SelectTrigger size="sm" aria-label={t("activity.clientLabel")} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("activity.allClients")}</SelectItem>
            {clients.map((client) => (
              <SelectItem key={client.id} value={client.id}>
                {client.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select
          value={statusFilter}
          onValueChange={(value) => setStatusFilter(value as ActivityStatusFilter)}
        >
          <SelectTrigger size="sm" aria-label={t("clients.filterStatus")} className="w-32">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("activity.allStatuses")}</SelectItem>
            <SelectItem value="active">{t("activity.activeOnly")}</SelectItem>
            <SelectItem value="failed">{t("activity.failedOnly")}</SelectItem>
          </SelectContent>
        </Select>

        <div className="ml-auto flex items-center gap-1.5">
          <RefreshButton
            label={tTask("refresh")}
            onRefresh={() =>
              subTab === "tasks"
                ? tasksQuery.refetch({ cancelRefetch: false })
                : logsQuery.refetch({ cancelRefetch: false })
            }
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-8 text-xs"
            onClick={() => (subTab === "tasks" ? onOpenTask() : onOpenActivityLogs())}
          >
            {subTab === "tasks" ? t("activity.openTaskCenter") : t("activity.openActivityLogs")}
            <ArrowRight className="size-3.5" />
          </Button>
        </div>
      </div>

      {/* Tasks sub-view */}
      {subTab === "tasks" ? (
        tasksQuery.isError ? (
          <div role="alert" className="flex items-center gap-2 py-4 text-sm text-negative">
            <span>{t("activity.loadFailed")}</span>
            <Button size="sm" variant="outline" onClick={() => void tasksQuery.refetch()}>
              {t("service.retry")}
            </Button>
          </div>
        ) : tasksQuery.isPending ? (
          <PageLoading className="min-h-0 py-10" />
        ) : runs.length === 0 ? (
          <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
            <ListChecks className="size-5 text-muted-foreground" />
            <p className="text-sm font-medium text-foreground">{t("activity.tasksEmpty")}</p>
            <p className="max-w-md text-xs leading-5 text-muted-foreground">
              {t("activity.tasksEmptyHint")}
            </p>
          </div>
        ) : (
          <ListScroll outside className="min-h-40 grow basis-0" contentClassName="divide-y divide-divider">
            {runs.map((run) => {
              const active = isTaskActive(run.status)
              const canCancel = run.cancelable && (run.status === "queued" || run.status === "running")
              const duration = !active && formatRunDuration(run.started_at, run.finished_at)
              const title = formatTaskListTitle(run, tTask)
              const type = formatTaskTypeLabel(run.task_type, tTask)
              const host = run.server_name?.trim()
              return (
                <div
                  key={run.id}
                  className="flex items-center gap-3 rounded-md px-2 py-3 text-xs transition-colors hover:bg-surface-hover focus-within:bg-surface-hover"
                >
                  <TaskTypeAvatar taskType={run.task_type} active={active} size="md" />
                  <button
                    type="button"
                    className="min-w-0 flex-1 rounded-sm text-left focus-visible:outline-2 focus-visible:outline-ring"
                    onClick={() => onOpenTask(run.id)}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="min-w-0 truncate text-sm font-medium text-foreground" title={run.title}>
                        {title}
                      </span>
                      {run.client_name ? (
                        <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                          {run.client_name}
                        </Badge>
                      ) : null}
                      <TaskStatusPill status={run.status} t={tTask} compact />
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                      {type !== title ? <span>{type}</span> : null}
                      {host && host !== title ? (
                        <span className="max-w-full truncate" title={host}>
                          {host}
                        </span>
                      ) : null}
                      <LogTimestamp value={run.created_at} inline />
                      {duration ? <span className="whitespace-nowrap tabular-nums">{duration}</span> : null}
                    </div>
                    {active ? (
                      <div className="mt-1.5 flex max-w-sm items-center gap-2">
                        <Progress value={run.progress} aria-label={tTask("detailProgress")} className="h-1 flex-1" />
                        <span className="font-mono text-xs tabular-nums text-muted-foreground">
                          <RollingNumber value={run.progress} />%
                        </span>
                      </div>
                    ) : run.status !== "succeeded" && run.error_message ? (
                      <p className="mt-1 truncate text-xs text-destructive" title={run.error_message}>
                        {run.error_message}
                      </p>
                    ) : null}
                  </button>
                  {canCancel ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      className="text-muted-foreground hover:text-negative"
                      disabled={cancelingId !== null}
                      title={tTask("cancelTask")}
                      aria-label={tTask("cancelTask") + " · " + title}
                      onClick={() => void handleCancelTask(run)}
                    >
                      {cancelingId === run.id ? (
                        <Loader2 className="size-3.5 animate-spin" />
                      ) : (
                        <CircleStop className="size-3.5" />
                      )}
                    </Button>
                  ) : null}
                </div>
              )
            })}
          </ListScroll>
        )
      ) : /* Operation logs sub-view */ logsQuery.isError ? (
        <div role="alert" className="flex items-center gap-2 py-4 text-sm text-negative">
          <span>{t("activity.loadFailed")}</span>
          <Button size="sm" variant="outline" onClick={() => void logsQuery.refetch()}>
            {t("service.retry")}
          </Button>
        </div>
      ) : logsQuery.isPending ? (
        <PageLoading className="min-h-0 py-10" />
      ) : logs.length === 0 ? (
        <div className="flex flex-col items-center gap-2 px-6 py-12 text-center">
          <Activity className="size-5 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">{t("activity.logsEmpty")}</p>
          <p className="max-w-md text-xs leading-5 text-muted-foreground">
            {t("activity.logsEmptyHint")}
          </p>
        </div>
      ) : (
        <ListScroll outside className="min-h-40 grow basis-0" contentClassName="divide-y divide-divider">
          {logs.map((log) => {
            const clientLabel = log.source?.replace(/^mcp:\s*/i, "") || "MCP"
            const actionText = actionLabel(tLogs, log.action)
            return (
              <button
                key={log.id}
                type="button"
                onClick={() => setSelectedLogId(log.id)}
                className="flex w-full items-center gap-3 rounded-md px-2 py-3 text-left text-xs transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-ring"
              >
                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-medium text-foreground">{actionText}</span>
                    <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal">
                      {clientLabel}
                    </Badge>
                    <InlineStatusBadge status={log.status} label={formatAuditStatusLabel(tLogs, log.status)} />
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                    {log.server_name ? <span>{log.server_name}</span> : null}
                    {log.resource ? (
                      <span className="max-w-md truncate font-mono" title={log.resource}>
                        {log.resource}
                      </span>
                    ) : null}
                    <LogTimestamp value={log.created_at} inline />
                    {log.duration ? (
                      <span className="font-mono tabular-nums">{formatLogDuration(log.duration)}</span>
                    ) : null}
                  </div>
                  {log.error_msg ? (
                    <p className="truncate text-xs text-destructive" title={log.error_msg}>
                      {log.error_msg}
                    </p>
                  ) : null}
                </div>
              </button>
            )
          })}
        </ListScroll>
      )}

      {/* Operation log detail dialog */}
      <Dialog
        open={selectedLogId !== null}
        onOpenChange={(open) => {
          if (!open) setSelectedLogId(null)
        }}
      >
        <DialogContent dismissOnEscape className="flex max-h-[85dvh] flex-col sm:max-w-2xl">
          <DialogHeader className="shrink-0">
            <DialogTitle>
              {selectedLog ? actionLabel(tLogs, selectedLog.action) : t("activity.detailTitle")}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-center gap-2">
                {selectedLog ? (
                  <>
                    <InlineStatusBadge status={selectedLog.status} label={formatAuditStatusLabel(tLogs, selectedLog.status)} />
                    <span className="font-mono text-xs">{selectedLog.id}</span>
                  </>
                ) : null}
              </div>
            </DialogDescription>
          </DialogHeader>
          {selectedLog ? (
            <ListScroll outside className="flex-1" contentClassName="space-y-4 py-1">
              <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <LogDetailItem label={t("activity.clientLabel")} value={selectedLog.source || "MCP"} />
                <LogDetailItem
                  label={t("activity.serverLabel")}
                  value={selectedLog.server_name || selectedLog.server_id || "—"}
                />
                <LogDetailItem
                  label={tLogs("columnTime")}
                  value={<LogTimestamp value={selectedLog.created_at} inline />}
                />
                <LogDetailItem
                  label={tLogs("columnDuration")}
                  value={formatLogDuration(selectedLog.duration)}
                />
                {selectedLog.resource ? (
                  <LogDetailItem
                    label={tLogs("columnResource")}
                    value={<span className="font-mono text-xs">{selectedLog.resource}</span>}
                  />
                ) : null}
                {selectedLog.error_msg ? (
                  <LogDetailItem
                    label={tLogs("detailError")}
                    value={<span className="text-destructive">{selectedLog.error_msg}</span>}
                  />
                ) : null}
              </div>
              {logDetailQuery.isPending ? (
                <PageLoading className="min-h-20" />
              ) : selectedLog.details ? (
                <div className="space-y-1.5">
                  <div className="text-xs font-medium text-muted-foreground">
                    {t("activity.resultLabel")}
                  </div>
                  <pre className="scrollbar-custom max-h-64 overflow-auto whitespace-pre-wrap rounded-md bg-surface-hover p-3 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
                    {selectedLog.details}
                  </pre>
                </div>
              ) : null}
            </ListScroll>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  )
}
