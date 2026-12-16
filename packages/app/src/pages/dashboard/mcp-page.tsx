import { useEffect, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import {
  Activity,
  CircleStop,
  ExternalLink,
  KeyRound,
  Loader2,
  ChevronRight,
  Plus,
  Wrench,
} from "lucide-react"
import { toast } from "sonner"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { PageHeader } from "@/components/page-header"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { CreateTokenDialog } from "@/components/automation/create-token-dialog"
import { CopyButton, MCPConnection } from "@/components/automation/mcp-connection"
import { MCPToolCatalog } from "@/components/automation/mcp-tool-catalog"
import { TokenEditDialog } from "@/components/automation/token-edit-dialog"
import { TokenPermissionsDialog } from "@/components/automation/token-permissions-dialog"
import { TokenSecretDialog, type ShownToken } from "@/components/automation/token-secret-dialog"
import { TokenTable } from "@/components/automation/token-table"
import type { TaskRunSummary } from "@/components/task-center/task-center-contracts"
import { formatTaskTypeLabel } from "@/components/task-center/task-labels"
import {
  formatRunDuration,
  isTaskActive,
  TaskStatusPill,
  TaskTypeAvatar,
} from "@/components/task-center/task-visuals"
import { automationApi, type AccessToken } from "@/lib/api/automation"
import { getApiUrl } from "@/lib/api-client"
import { subscribeRealtimeEvents } from "@/lib/api/realtime-events"
import { taskCenterApi } from "@/lib/api/task-center"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { useRuntime } from "@/shell/runtime"
import { PageLoading } from "@/components/page-loading"

const MCP_TASKS_QUERY_KEY = queryKeys.taskCenter.recentApi

export default function MCPPage() {
  const { t } = useTranslation("automation")
  const { t: tTask, i18n } = useTranslation("taskCenter")
  const navigate = useNavigate()
  const { confirm, confirmDialog } = useConfirmDialog()
  const queryClient = useQueryClient()
  const { runtime } = useRuntime()
  const web = runtime?.profile === "web"

  const [activeTab, setActiveTab] = useState<"tokens" | "tools" | "runs">("tokens")
  const [creating, setCreating] = useState(false)
  const [viewing, setViewing] = useState<AccessToken | null>(null)
  const [editing, setEditing] = useState<AccessToken | null>(null)
  const [shown, setShown] = useState<ShownToken | null>(null)
  const [cancelingId, setCancelingId] = useState<string | null>(null)

  const endpoint = useMemo(
    () => (typeof window === "undefined" ? "/api/v1/mcp" : new URL(getApiUrl("/mcp"), window.location.href).href),
    [],
  )

  const tokens = useQuery({
    queryKey: queryKeys.automation.tokens,
    queryFn: automationApi.listTokens,
    enabled: web,
  })
  const recentTasks = useQuery({
    queryKey: MCP_TASKS_QUERY_KEY,
    queryFn: () => taskCenterApi.list({ trigger_type: ["api"], page: 1, page_size: 15 }),
    enabled: web && activeTab === "runs",
    refetchInterval: 30_000,
  })

  useEffect(() => {
    if (!web || activeTab !== "runs") return
    let timer: number | null = null
    const unsubscribe = subscribeRealtimeEvents((event) => {
      if (!event.type.startsWith("task.")) return
      if (timer !== null) return
      timer = window.setTimeout(() => {
        timer = null
        void queryClient.invalidateQueries({ queryKey: MCP_TASKS_QUERY_KEY })
      }, 400)
    })
    return () => {
      unsubscribe()
      if (timer !== null) window.clearTimeout(timer)
    }
  }, [activeTab, queryClient, web])

  const handleCancelTask = async (run: TaskRunSummary) => {
    if (cancelingId || !await confirm({ title: tTask("cancelTask"), description: tTask("confirmCancel", { name: run.title || run.task_type }), confirmText: tTask("cancelTask"), variant: "destructive" })) return
    setCancelingId(run.id)
    try {
      await taskCenterApi.cancel(run.id)
      toast.success(tTask("cancelRequested"))
      await queryClient.invalidateQueries({ queryKey: queryKeys.taskCenter.root })
    } catch (error) {
      toast.error(getErrorMessage(error, tTask("cancelFailed")))
    } finally {
      setCancelingId(null)
    }
  }

  if (!web) return <p className="p-4 text-sm text-muted-foreground">{t("webOnly")}</p>

  const mcpRuns = recentTasks.data?.runs ?? []
  return (
    <>
      {confirmDialog}
      <PageHeader title={t("mcpTitle")} />
      <DashboardPageContent className="mx-auto min-h-0 w-full max-w-6xl gap-7 overflow-y-auto">
        <section className="shrink-0 space-y-3">
          <div className="flex flex-wrap items-center gap-3">
            <h2 className="text-sm font-medium">{t("endpointLabel")}</h2>
            <div className="flex min-w-0 flex-1 basis-60 items-center gap-2 rounded-md bg-surface-hover pl-3 pr-1">
              <code className="min-w-0 flex-1 select-all break-all font-mono text-xs">{endpoint}</code>
              <CopyButton value={endpoint} label={t("copyEndpoint")} />
            </div>
            <Button onClick={() => setCreating(true)}><Plus />{t("createToken")}</Button>
          </div>
          <details className="group max-w-[var(--reading-width)]">
            <summary className="flex w-fit cursor-pointer items-center gap-1 text-sm text-muted-foreground hover:text-foreground">
              <ChevronRight className="size-4 transition-transform group-open:rotate-90" />{t("connectionTitle")}
            </summary>
            <p className="my-3 text-xs leading-5 text-muted-foreground">{t("connectionDescription")}</p>
            <MCPConnection />
          </details>
        </section>

        <Tabs value={activeTab} onValueChange={value => {
          if (value === "tokens" || value === "tools" || value === "runs") setActiveTab(value)
        }} className="min-w-0 shrink-0 gap-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <TabsList className="h-auto max-w-full flex-wrap">
              <TabsTrigger value="tokens"><KeyRound className="hidden sm:block" />{t("tabs.tokens")}</TabsTrigger>
              <TabsTrigger value="tools"><Wrench className="hidden sm:block" />{t("tabs.tools")}</TabsTrigger>
              <TabsTrigger value="runs"><Activity className="hidden sm:block" />{t("tabs.runs")}</TabsTrigger>
            </TabsList>
            {activeTab === "runs" ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => navigate("/dashboard/tasks")}
              >
                {t("recentTasksViewAll")}
                <ExternalLink className="ml-1.5 size-3.5" />
              </Button>
            ) : null}
          </div>

          <TabsContent value="tokens" className="mt-0">
            {tokens.isPending && <PageLoading className="min-h-0 py-10" />}
            {tokens.isError && (
              <div role="alert" className="flex flex-wrap items-center gap-3 py-2 text-sm text-destructive">
                {t("loadFailed")}
                <Button variant="outline" size="sm" onClick={() => void tokens.refetch()}>
                  {t("retry")}
                </Button>
              </div>
            )}
            {tokens.data &&
              (tokens.data.length > 0 ? (
                <TokenTable
                  tokens={tokens.data}
                  onViewPermissions={setViewing}
                  onEdit={setEditing}
                  onShowToken={(token, value) => setShown({ token, value })}
                />
              ) : (
                <p className="py-10 text-center text-sm text-muted-foreground">{t("empty")}</p>
              ))}
          </TabsContent>

          <TabsContent value="tools" className="mt-0">
            <MCPToolCatalog />
          </TabsContent>

          <TabsContent value="runs" className="mt-0 space-y-3">
            <p className="text-xs text-muted-foreground">{t("recentTasksDescription")}</p>
            {recentTasks.isPending ? (
              <PageLoading className="min-h-0 py-10" />
            ) : recentTasks.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-negative">
                {t("loadFailed")}<Button size="sm" variant="outline" disabled={recentTasks.isFetching} onClick={() => void recentTasks.refetch()}>{t("retry")}</Button>
              </div>
            ) : mcpRuns.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-6 py-10 text-center">
                <div className="text-muted-foreground">
                  <Activity className="size-5" />
                </div>
                <p className="text-sm font-medium text-foreground">{t("recentTasksEmpty")}</p>
                <p className="max-w-md text-xs text-muted-foreground">{t("recentTasksEmptyHint")}</p>
              </div>
            ) : (
              <div className="divide-y divide-divider">
                {mcpRuns.map((run) => {
                  const active = isTaskActive(run.status)
                  const canCancel = run.cancelable && (run.status === "queued" || run.status === "running")
                  const duration = formatRunDuration(run.started_at, run.finished_at)
                  return (
                    <div
                      key={run.id}
                      className="flex items-center gap-3.5 rounded-md px-2 py-3 text-xs transition-colors hover:bg-surface-hover"
                    >
                      <TaskTypeAvatar taskType={run.task_type} active={active} size="md" />
                      <button
                        type="button"
                        className="min-w-0 flex-1 text-left focus-visible:outline-2 focus-visible:outline-ring"
                        onClick={() => navigate(`/dashboard/tasks?run=${encodeURIComponent(run.id)}`)}
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="truncate text-sm font-medium text-foreground">
                            {run.title}
                          </span>
                          <TaskStatusPill status={run.status} t={tTask} compact />
                        </div>
                        <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          <span>{formatTaskTypeLabel(run.task_type, tTask)}</span>
                          {run.server_name ? <span className="min-w-0 break-all">· {run.server_name}</span> : null}
                          {duration ? <span className="tabular-nums">· {duration}</span> : null}
                          <span className="tabular-nums">
                            ·{" "}
                            {new Intl.DateTimeFormat(i18n.language, {
                              month: "2-digit",
                              day: "2-digit",
                              hour: "2-digit",
                              minute: "2-digit",
                              second: "2-digit",
                            }).format(new Date(run.created_at))}
                          </span>
                        </div>
                        {active ? (
                          <div className="mt-1.5 flex max-w-sm items-center gap-2">
                            <Progress value={run.progress} className="h-1 flex-1" />
                            <span className="font-mono text-xs tabular-nums text-muted-foreground">
                              {run.progress}%
                            </span>
                          </div>
                        ) : run.status !== "succeeded" && run.error_message ? (
                          <p className="mt-1 truncate text-xs text-destructive" title={run.error_message}>
                            {run.error_message}
                          </p>
                        ) : null}
                      </button>
                      <div className="flex shrink-0 items-center gap-1">
                        {canCancel ? (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="text-muted-foreground hover:text-negative"
                            disabled={cancelingId !== null}
                            title={tTask("cancelTask")}
                            aria-label={tTask("cancelTask")}
                            onClick={() => void handleCancelTask(run)}
                          >
                            {cancelingId === run.id ? (
                              <Loader2 className="size-3.5 animate-spin" />
                            ) : (
                              <CircleStop className="size-3.5" />
                            )}
                          </Button>
                        ) : null}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          className="text-muted-foreground hover:text-foreground"
                          title={tTask("viewDetails")}
                          aria-label={tTask("viewDetails")}
                          onClick={() => navigate(`/dashboard/tasks?run=${encodeURIComponent(run.id)}`)}
                        >
                          <ExternalLink className="size-3.5" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </TabsContent>
        </Tabs>
      </DashboardPageContent>

      <CreateTokenDialog open={creating} onOpenChange={setCreating} />
      <TokenPermissionsDialog token={viewing} onClose={() => setViewing(null)} onEdit={setEditing} />
      <TokenEditDialog token={editing} onClose={() => setEditing(null)} />
      <TokenSecretDialog shown={shown} onClose={() => setShown(null)} />
    </>
  )
}
