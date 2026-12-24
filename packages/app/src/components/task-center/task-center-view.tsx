import { RollingNumber } from "@/components/motion/rolling-number"
import { ListScroll } from "@/components/ui/scroll-area"
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  CircleStop,
  GitBranch,
  History,
  Inbox,
  Loader2,
  PanelRightOpen,
  RotateCcw,
  SlidersHorizontal,
  X,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { FileSnapshotRestoreDialog } from "@/components/ai-mcp/file-snapshot-restore-dialog"
import { useAIMCPPreviewStore } from "@/lib/ai-mcp-preview"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { DashboardPageContent } from "@/components/dashboard-page-content"
import { PageHeader } from "@/components/page-header"
import { PageLoading } from "@/components/page-loading"
import { useOptionalClientAuth } from "@/components/client-auth-provider"
import type {
  SubscribeRealtimeEvents,
  TaskCenterApi,
  TaskEvent,
  TaskRun,
  TaskRunListResponse,
  TaskRunStatus,
  TaskRunSummary,
} from "@/components/task-center/task-center-contracts"
import { patchTaskRunDetail, patchTaskRunList, taskRealtimePatchFromEvent } from "@/components/task-center/task-center-realtime"
import { TaskInspector } from "@/components/task-center/task-inspector"
import { formatTaskTypeLabel, primaryTaskTypeFilterValues } from "@/components/task-center/task-labels"
import {
  ACTIVE_STATUSES,
  ATTENTION_STATUSES,
  formatRunDuration,
  formatTaskListTitle,
  formatTaskDate,
  formatTaskResourcePreview,
  formatTaskShortTime,
  isTaskActive,
  statusLabelKeys,
  TaskStatusPill,
  TaskTypeAvatar,
  triggerTypeLabel,
} from "@/components/task-center/task-visuals"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { RefreshButton } from "@/components/ui/refresh-button"
import { Button } from "@/components/ui/button"
import { DataTableFacetedFilter } from "@/components/ui/data-table-faceted-filter"
import { Switch } from "@/components/ui/switch"
import { SearchInput } from "@/components/ui/input"
import { Progress } from "@/components/ui/progress"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useSystemConfig } from "@/contexts/system-config-context"
import { taskCenterRunsQueryOptions } from "@/lib/dashboard-query-options"
import { getErrorMessage } from "@/lib/error-utils"
import { formatBytesString } from "@/lib/format-utils"
import { queryKeys } from "@/lib/query-keys"
import { TablePagination } from "@/components/ui/table-pagination"
import { DEFAULT_TABLE_PAGE_SIZE } from "@/lib/table-pagination"
import { cn } from "@/lib/utils"
import { getEffectiveLocale, getEffectiveTimezone } from "@/utils/datetime"

type StatusFilter = "all" | "active" | "attention" | TaskRunStatus
const DETAIL_STATUS_FILTERS: TaskRunStatus[] = ["queued", "running", "canceling", "failed", "partial_success", "timeout", "unknown", "canceled"]

const TRIGGERS: TaskRun["trigger_type"][] = ["manual", "scheduled", "api", "system"]
const SPLIT_MIN_WIDTH = 360
const SPLIT_MAX_WIDTH = 680
const SPLIT_DEFAULT_WIDTH = 420
const SPLIT_STORAGE_KEY = "easyssh.task-center.list-width"

export interface TaskCenterViewProps {
  api: TaskCenterApi
  subscribeEvents?: SubscribeRealtimeEvents | null
  hidePageHeader?: boolean
  schedulesContent?: ReactNode
  activeTab?: "runs" | "schedules"
  onTabChange?: (tab: "runs" | "schedules") => void
  definitionFilter?: { id: string; name?: string } | null
  onClearDefinitionFilter?: () => void
  onDownloadArtifact?: (run: TaskRun) => Promise<void>
  onNavigatePath?: (path: string) => void
  onAnalyzeTask?: (run: TaskRun) => void
  requestedRunID?: string | null
  onClearRequestedRun?: () => void
}

export function TaskCenterView({
  api,
  subscribeEvents = null,
  hidePageHeader = false,
  schedulesContent,
  activeTab: controlledTab,
  onTabChange,
  definitionFilter = null,
  onClearDefinitionFilter,
  onDownloadArtifact,
  onNavigatePath,
  onAnalyzeTask,
  requestedRunID: externalRequestedRunID,
  onClearRequestedRun,
}: TaskCenterViewProps) {
  const { t, i18n } = useTranslation("taskCenter")
  const clientAuth = useOptionalClientAuth()
  const { config: systemConfig } = useSystemConfig()
  const effectiveLocale = useMemo<"zh-CN" | "en-US">(() => {
    const resolved = clientAuth?.user || systemConfig?.default_language
      ? getEffectiveLocale(clientAuth?.user ?? null, systemConfig ?? null)
      : i18n.language
    return resolved === "en-US" ? "en-US" : "zh-CN"
  }, [clientAuth?.user, i18n.language, systemConfig])
  const effectiveTimezone = useMemo(
    () => getEffectiveTimezone(clientAuth?.user ?? null, systemConfig ?? null),
    [clientAuth?.user, systemConfig],
  )
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()
  const isWideSplit = useMediaQuery("(min-width: 1024px)")
  const split = useSplitListWidth()

  const [uncontrolledTab, setUncontrolledTab] = useState<"runs" | "schedules">("runs")
  const currentTab = controlledTab ?? uncontrolledTab
  const [visitedSchedules, setVisitedSchedules] = useState(currentTab === "schedules")
  const handleTabChange = useCallback((value: string) => {
    const next = value === "schedules" ? "schedules" : "runs"
    if (next === "schedules") setVisitedSchedules(true)
    if (controlledTab === undefined) setUncontrolledTab(next)
    onTabChange?.(next)
  }, [controlledTab, onTabChange])

  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState<number>(DEFAULT_TABLE_PAGE_SIZE)
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [advanced, setAdvanced] = useState(false)
  const [excludeMicro, setExcludeMicro] = useState(true)
  const [taskTypeFilters, setTaskTypeFilters] = useState<string[]>([])
  const [triggerFilters, setTriggerFilters] = useState<TaskRun["trigger_type"][]>([])
  const [keyword, setKeyword] = useState("")
  const deferredKeyword = useDeferredValue(keyword.trim())
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null)
  const [inspectorCollapsed, setInspectorCollapsed] = useState(false)
  const selectedRunIdRef = useRef<string | null>(null)
  const [pendingActions, setPendingActions] = useState<Record<string, "cancel" | "retry">>({})
  const pendingActionsRef = useRef<Record<string, "cancel" | "retry">>({})
  const [downloadingArtifactId, setDownloadingArtifactId] = useState<string | null>(null)
  const [loadingEvents, setLoadingEvents] = useState(false)
  const [timelineMode, setTimelineMode] = useState(false)
  const [snapshotsOpen, setSnapshotsOpen] = useState(false)
  const previewStore = useAIMCPPreviewStore()
  const handledRequestedRunRef = useRef<string | null>(null)
  const previousDefinition = useRef(definitionFilter?.id)

  useEffect(() => {
    if (previousDefinition.current === definitionFilter?.id) return
    previousDefinition.current = definitionFilter?.id
    setSelectedRunId(null)
    setPage(1)
  }, [definitionFilter?.id])

  const listParams = useMemo(() => {
    const status = statusFilter === "active"
      ? ACTIVE_STATUSES
      : statusFilter === "attention"
        ? ATTENTION_STATUSES
        : statusFilter === "all"
          ? undefined
          : [statusFilter]
    const shouldExcludeMicro = excludeMicro && taskTypeFilters.length === 0
    return {
      ...(status ? { status } : {}),
      ...(taskTypeFilters.length > 0 ? { task_type: taskTypeFilters } : {}),
      ...(triggerFilters.length > 0 ? { trigger_type: triggerFilters } : {}),
      ...(definitionFilter?.id ? { definition_id: definitionFilter.id } : {}),
      ...(shouldExcludeMicro ? { exclude_micro: true } : {}),
      ...(deferredKeyword ? { keyword: deferredKeyword } : {}),
      page,
      page_size: pageSize,
    }
  }, [deferredKeyword, definitionFilter?.id, excludeMicro, page, pageSize, statusFilter, taskTypeFilters, triggerFilters])

  const runsQuery = useQuery({
    ...taskCenterRunsQueryOptions(listParams, api),
    // A new filter is a new result set. Background refreshes retain the current query's data.
    placeholderData: undefined,
    enabled: currentTab === "runs",
    refetchInterval: 60_000,
  })

  const runs = runsQuery.data?.runs ?? []
  const totalPages = Math.max(1, runsQuery.data?.total_pages ?? 1)
  const totalRuns = runsQuery.data?.total ?? 0
  const loading = runsQuery.isPending
  const refreshing = runsQuery.isFetching && !loading

  // 新任务插入首行时保留正在阅读的详情。自动选择只对当前查询的宽屏分栏有效。
  const listScope = JSON.stringify(listParams)
  const [preview, setPreview] = useState<{ scope: string; id: string } | null>(null)
  const previousId = preview?.scope === listScope ? preview.id : null
  const previewId = previousId && runs.some(run => run.id === previousId) ? previousId : runs[0]?.id
  const effectiveSelectedRunId = selectedRunId ?? (isWideSplit && !inspectorCollapsed ? previewId ?? null : null)
  if (!selectedRunId && effectiveSelectedRunId && previousId !== effectiveSelectedRunId) {
    setPreview({ scope: listScope, id: effectiveSelectedRunId })
  }

  const showInspector = isWideSplit && !inspectorCollapsed && (effectiveSelectedRunId !== null || loading)
  const reopenInspectorRef = useRef<HTMLButtonElement>(null)

  const detailQuery = useQuery({
    queryKey: queryKeys.taskCenter.detail(effectiveSelectedRunId ?? "none"),
    queryFn: async () => {
      const id = effectiveSelectedRunId
      if (!id) throw new Error(t("detailsLoadFailed"))
      const next = await api.get(id)
      const previous = queryClient.getQueryData<Awaited<ReturnType<TaskCenterApi["get"]>>>(queryKeys.taskCenter.detail(id))
      if (!previous?.eventPage || !next.eventPage || previous.eventPage.next_after_id <= next.eventPage.next_after_id) {
        return next
      }
      const freshById = new Map(next.events.map((event) => [event.id, event]))
      let mergedEvents = previous.events.map((event) => freshById.get(event.id) ?? event)
      let eventPage = { ...previous.eventPage }
      if (api.events) {
        try {
          const tail = await api.events(id, previous.eventPage.next_after_id)
          const existingIds = new Set(mergedEvents.map((event) => event.id))
          const appended = tail.events.filter((event) => !existingIds.has(event.id))
          if (appended.length > 0) {
            mergedEvents = [...mergedEvents, ...appended]
          }
          eventPage = {
            ...tail,
            events: mergedEvents,
            next_after_id: tail.next_after_id || previous.eventPage.next_after_id,
          }
        } catch {
          // 保留已有分页事件。
        }
      }
      return { ...next, events: mergedEvents, eventPage }
    },
    enabled: currentTab === "runs" && effectiveSelectedRunId !== null && (isWideSplit ? !inspectorCollapsed : selectedRunId !== null),
    refetchInterval: (query) => query.state.data && ACTIVE_STATUSES.includes(query.state.data.run.status) ? 2500 : false,
    staleTime: 0,
  })
  const selected = detailQuery.data ?? null

  const refetchRuns = runsQuery.refetch
  const refetchAll = useCallback(async () => {
    await refetchRuns()
  }, [refetchRuns])

  useEffect(() => {
    if (runsQuery.data && page > totalPages) setPage(totalPages)
  }, [page, runsQuery.data, totalPages])
  useEffect(() => {
    selectedRunIdRef.current = effectiveSelectedRunId
  }, [effectiveSelectedRunId])

  useEffect(() => {
    if (!subscribeEvents || currentTab !== "runs") return
    let authoritativeRefreshTimer: number | null = null
    let detailRefreshTimer: number | null = null
    let detailRefreshTaskId: string | null = null

    const scheduleAuthoritativeRefresh = () => {
      if (authoritativeRefreshTimer !== null) return
      authoritativeRefreshTimer = window.setTimeout(() => {
        authoritativeRefreshTimer = null
        void refetchAll()
      }, 500)
    }

    const scheduleDetailRefresh = (taskId: string) => {
      if (selectedRunIdRef.current !== taskId) return
      if (detailRefreshTimer !== null && detailRefreshTaskId === taskId) return
      if (detailRefreshTimer !== null) window.clearTimeout(detailRefreshTimer)
      detailRefreshTaskId = taskId
      detailRefreshTimer = window.setTimeout(() => {
        detailRefreshTimer = null
        detailRefreshTaskId = null
        void queryClient.invalidateQueries({
          queryKey: queryKeys.taskCenter.detail(taskId),
        })
      }, 750)
    }

    const unsubscribe = subscribeEvents((event) => {
      if (!event.type.startsWith("task.")) return
      const patch = taskRealtimePatchFromEvent(event)
      if (!patch || !patch.hasConcreteUpdate || event.type !== "task.updated") {
        if (patch?.taskId) scheduleDetailRefresh(patch.taskId)
        scheduleAuthoritativeRefresh()
        return
      }
      const taskId = patch.taskId

      let foundCachedRun = false
      let statusChanged = false
      queryClient.setQueriesData<TaskRunListResponse>(
        { queryKey: ["task-center", "runs"] },
        (current) => {
          if (!current) return current
          const result = patchTaskRunList(current, patch)
          foundCachedRun = foundCachedRun || result.found
          statusChanged = statusChanged || result.statusChanged
          return result.data
        },
      )

      queryClient.setQueryData<{ run: TaskRun; events: TaskEvent[] }>(
        queryKeys.taskCenter.detail(taskId),
        (current) => current ? patchTaskRunDetail(current, patch) : current,
      )

      scheduleDetailRefresh(taskId)
      if (!foundCachedRun || statusChanged) scheduleAuthoritativeRefresh()
    })
    return () => {
      unsubscribe()
      if (authoritativeRefreshTimer !== null) window.clearTimeout(authoritativeRefreshTimer)
      if (detailRefreshTimer !== null) window.clearTimeout(detailRefreshTimer)
    }
  }, [currentTab, queryClient, refetchAll, subscribeEvents])

  const requestedRunID = externalRequestedRunID ?? null
  const clearRequestedRun = useCallback(() => {
    if (!requestedRunID) return
    handledRequestedRunRef.current = requestedRunID
    onClearRequestedRun?.()
  }, [onClearRequestedRun, requestedRunID])

  const openDetails = useCallback((runId: string) => {
    clearRequestedRun()
    setSelectedRunId(runId)
    setInspectorCollapsed(false)
  }, [clearRequestedRun])

  useEffect(() => {
    if (!requestedRunID) {
      handledRequestedRunRef.current = null
      return
    }
    if (handledRequestedRunRef.current === requestedRunID) return
    handledRequestedRunRef.current = requestedRunID
    setSelectedRunId(requestedRunID)
    setInspectorCollapsed(false)
  }, [requestedRunID])

  // Navigate deliberately; SSE and manual revalidation must not reset the inspector.
  function changePage(next: number = 1) {
    setSelectedRunId(null)
    clearRequestedRun()
    setPage(next)
  }

  const runAction = useCallback(async (action: "cancel" | "retry", run: TaskRun) => {
    if (pendingActionsRef.current[run.id]) return
    const name = run.title || formatTaskTypeLabel(run.task_type, t)
    const label = t(action === "cancel" ? "cancelTask" : "retryTask")
    if (!await confirm({
      title: label, confirmText: label,
      description: t(action === "cancel" ? "confirmCancel" : "confirmRetry", { name }),
      variant: action === "cancel" ? "destructive" : "default",
    })) return
    if (pendingActionsRef.current[run.id]) return
    pendingActionsRef.current = { ...pendingActionsRef.current, [run.id]: action }
    setPendingActions(pendingActionsRef.current)
    try {
      const result = action === "cancel"
        ? await api.cancel(run.id)
        : await api.retry(run.id)
      toast.success(t(action === "cancel" ? "cancelRequested" : "retrySubmitted"))
      await queryClient.invalidateQueries({ queryKey: queryKeys.taskCenter.root })
      if (action === "retry" && "retry_of_id" in result && result.id) {
        setSelectedRunId(result.id)
        setInspectorCollapsed(false)
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t(action === "cancel" ? "cancelFailed" : "retryFailed")))
    } finally {
      const next = { ...pendingActionsRef.current }
      delete next[run.id]
      pendingActionsRef.current = next
      setPendingActions(next)
    }
  }, [api, confirm, queryClient, t])

  const handleDownloadArtifact = useCallback(async (run: TaskRun) => {
    if (!onDownloadArtifact || downloadingArtifactId) return
    setDownloadingArtifactId(run.id)
    try {
      await onDownloadArtifact(run)
    } catch (error) {
      toast.error(getErrorMessage(error, t("downloadArtifactFailed")))
    } finally {
      setDownloadingArtifactId(null)
    }
  }, [downloadingArtifactId, onDownloadArtifact, t])

  const handleLoadMoreEvents = useCallback(() => {
    if (!selected || !api.events || !selected.eventPage || loadingEvents) return
    const id = selected.run.id
    setLoadingEvents(true)
    void api.events(id, selected.eventPage.next_after_id)
      .then((nextPage) => {
        queryClient.setQueryData<Awaited<ReturnType<TaskCenterApi["get"]>>>(
          queryKeys.taskCenter.detail(id),
          (current) => current
            ? {
                ...current,
                events: [
                  ...current.events,
                  ...nextPage.events.filter((e) => !current.events.some((old) => old.id === e.id)),
                ],
                eventPage: nextPage,
              }
            : current,
        )
      })
      .catch((error) => toast.error(getErrorMessage(error, t("loadFailed"))))
      .finally(() => setLoadingEvents(false))
  }, [api, loadingEvents, queryClient, selected, t])

  const formatTimestamp = useCallback(
    (value: string | undefined) => formatTaskDate(value, effectiveLocale, effectiveTimezone),
    [effectiveLocale, effectiveTimezone],
  )
  const formatShortTimestamp = useCallback(
    (value: string | undefined) => formatTaskShortTime(value, effectiveLocale, effectiveTimezone),
    [effectiveLocale, effectiveTimezone],
  )

  const statuses: { value: StatusFilter; label: string }[] = [
    { value: "all", label: t("filterAll") },
    { value: "active", label: t("filterActive") },
    { value: "attention", label: t("filterAttention") },
    { value: "succeeded", label: t("filterSucceeded") },
  ]
  const detailStatus = DETAIL_STATUS_FILTERS.find(status => status === statusFilter)
  const chips = [
    ...(detailStatus ? [{ key: "status", label: t(statusLabelKeys[detailStatus]), remove: () => setStatusFilter("all") }] : []),
    ...taskTypeFilters.map(type => ({
      key: "type:" + type,
      label: formatTaskTypeLabel(type, t),
      remove: () => setTaskTypeFilters(taskTypeFilters.filter(item => item !== type)),
    })),
    ...triggerFilters.map(trigger => ({
      key: "trigger:" + trigger,
      label: triggerTypeLabel(trigger, t),
      remove: () => setTriggerFilters(triggerFilters.filter(item => item !== trigger)),
    })),
    ...(!excludeMicro && !taskTypeFilters.length ? [{
      key: "micro", label: t("showMicroTasks"), remove: () => setExcludeMicro(true),
    }] : []),
    ...(definitionFilter ? [{
      key: "definition",
      label: t("definitionFilterLabel") + ": " + (definitionFilter.name || definitionFilter.id),
      remove: onClearDefinitionFilter,
    }] : []),
  ]
  const hasActiveFilters = Boolean(chips.length || statusFilter !== "all" || keyword)
  function resetAllFilters() {
    changePage()
    setStatusFilter("all")
    setKeyword("")
    setExcludeMicro(true)
    setTaskTypeFilters([])
    setTriggerFilters([])
    onClearDefinitionFilter?.()
  }

  const renderInspectorPanel = (onClose?: () => void) => {
    if (!effectiveSelectedRunId && loading) return <PageLoading className="min-h-36 flex-1" />
    if (!effectiveSelectedRunId) {
      return (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="flex size-8 items-center justify-center text-muted-foreground">
            <Inbox className="size-5" />
          </div>
          <div className="max-w-xs space-y-1">
            <p className="text-sm font-medium text-foreground">{t("inspectorEmptyTitle")}</p>
            <p className="text-xs leading-5 text-muted-foreground">{t("inspectorEmptyDescription")}</p>
          </div>
        </div>
      )
    }

    if (detailQuery.isError && !selected) {
      return (
        <div role="alert" className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center text-sm">
          <p className="break-words text-destructive">{getErrorMessage(detailQuery.error, t("loadFailed"))}</p>
          {onClose && <Button variant="ghost" size="sm" onClick={onClose}>{t("inspectorClose")}</Button>}
          <Button variant="outline" size="sm" onClick={() => void detailQuery.refetch()}>
            {t("refresh")}
          </Button>
        </div>
      )
    }

    if (!selected) {
      return <PageLoading className="min-h-56 flex-1" />
    }

    const canDownload = Boolean(
      onDownloadArtifact &&
      selected.run.task_type === "sftp_download" &&
      selected.run.status === "succeeded" &&
      selected.run.source_type === "transfer_job" &&
      selected.run.source_id,
    )

    return (
      <TaskInspector
        key={selected.run.id}
        refreshError={detailQuery.error ? getErrorMessage(detailQuery.error, t("detailsLoadFailed")) : undefined}
        run={selected.run}
        events={selected.events}
        moreEvents={selected.eventPage?.has_more}
        loadingEvents={loadingEvents}
        loadMore={handleLoadMoreEvents}
        pendingAction={pendingActions[selected.run.id]}
        downloadingArtifact={downloadingArtifactId === selected.run.id}
        onDownloadArtifact={canDownload ? () => void handleDownloadArtifact(selected.run) : undefined}
        onAction={runAction}
        onRefresh={() => detailQuery.refetch({ cancelRefetch: false })}
        onClose={onClose}
        onNavigatePath={onNavigatePath}
        onAnalyzeTask={onAnalyzeTask}
        t={t}
        formatTimestamp={formatTimestamp}
      />
    )
  }

  const runsContent = (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto scrollbar-custom">
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <div className="flex max-w-full items-center gap-1 overflow-x-auto" role="group" aria-label={t("statusFilter")}>
          {statuses.map(item => (
            <Button key={item.value} size="sm"
              variant="ghost"
              className="px-2.5 text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
              aria-pressed={item.value === statusFilter}
              onClick={() => { changePage(); setStatusFilter(item.value) }}>
              {item.label}
            </Button>
          ))}
        </div>
        <div className="ml-auto flex min-w-0 flex-1 items-center justify-end gap-2 basis-72">
          <SearchInput value={keyword} aria-label={t("searchPlaceholder")}
            placeholder={t("searchPlaceholder")} className="h-8 max-w-72"
            onChange={event => { changePage(); setKeyword(event.target.value) }} />
          <Button variant={timelineMode ? "secondary" : "outline"} size="sm" aria-pressed={timelineMode}
            title={t("aiOps.timelineToggle")} onClick={() => setTimelineMode((v) => !v)}>
            <GitBranch className="size-3.5" /><span className="hidden sm:inline">{t("aiOps.timelineToggle")}</span>
          </Button>
          <Button variant="outline" size="sm" title={t("aiOps.fileSnapshots")} onClick={() => setSnapshotsOpen(true)}>
            <History className="size-3.5" />
            <span className="hidden md:inline">{t("aiOps.fileSnapshots")}</span>
            {previewStore.file_snapshots.length > 0 ? (
              <Badge variant="secondary" className="h-4 px-1 text-[10px] tabular-nums">
                {previewStore.file_snapshots.length}
              </Badge>
            ) : null}
          </Button>
          <Button variant={advanced ? "secondary" : "outline"} size="sm" aria-expanded={advanced}
            title={t("moreFilters")} aria-label={t("moreFilters")} onClick={() => setAdvanced(!advanced)}>
            <SlidersHorizontal /><span className="hidden sm:inline">{t("moreFilters")}</span>
          </Button>
          <RefreshButton label={t("refresh")} disabled={loading} onRefresh={() => Promise.all([
            refetchRuns({ cancelRefetch: false }),
            effectiveSelectedRunId && !inspectorCollapsed && detailQuery.refetch({ cancelRefetch: false }),
          ])} />
          {isWideSplit && inspectorCollapsed && (
            <Button ref={reopenInspectorRef} variant="outline" size="icon-sm" aria-label={t("inspectorOpen")} title={t("inspectorOpen")}
              onClick={() => setInspectorCollapsed(false)}><PanelRightOpen /></Button>
          )}
        </div>
      </div>
      {advanced && (
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <Select value={detailStatus ?? "all"} onValueChange={value => {
            changePage()
            setStatusFilter(DETAIL_STATUS_FILTERS.find(item => item === value) ?? "all")
          }}>
            <SelectTrigger aria-label={t("statusFilter")} size="sm"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">{t("statusFilter")}</SelectItem>
              {DETAIL_STATUS_FILTERS.map(status => <SelectItem key={status} value={status}>{t(statusLabelKeys[status])}</SelectItem>)}
            </SelectContent>
          </Select>
          <DataTableFacetedFilter
            title={t("typeFilterPlaceholder")}
            options={primaryTaskTypeFilterValues.map(value => ({ value, label: formatTaskTypeLabel(value, t) }))}
            values={taskTypeFilters}
            onValuesChange={values => { changePage(); setTaskTypeFilters(values) }}
          />
          <DataTableFacetedFilter
            title={t("triggerFilterPlaceholder")}
            options={TRIGGERS.map(value => ({ value, label: triggerTypeLabel(value, t) }))}
            values={triggerFilters}
            onValuesChange={values => { changePage(); setTriggerFilters(TRIGGERS.filter(item => values.includes(item))) }}
          />
          {!taskTypeFilters.length && (
            <label className="flex items-center gap-2 text-sm">
              <Switch checked={excludeMicro} onCheckedChange={value => { changePage(); setExcludeMicro(value) }} />
              {t("hideMicroTasks")}
            </label>
          )}
        </div>
      )}
      {chips.length > 0 && (
        <ListScroll className="max-h-28 shrink-0" contentClassName="flex flex-wrap items-center gap-1">
          {chips.map(chip => chip.remove ? (
            <Button key={chip.key} size="sm" variant="secondary" className="max-w-full" title={chip.label}
              aria-label={t("clearFilter") + ": " + chip.label} onClick={() => { changePage(); chip.remove?.() }}>
              <span className="truncate">{chip.label}</span><X />
            </Button>
          ) : <span key={chip.key} className="truncate text-sm">{chip.label}</span>)}
          <Button variant="ghost" size="sm" onClick={resetAllFilters}>{t("resetFilters")}</Button>
        </ListScroll>
      )}
      {runsQuery.error && (
        <div role="alert" className="flex items-center justify-between gap-2 text-sm text-destructive">
          <span className="break-words">{getErrorMessage(runsQuery.error, t("loadFailed"))}</span>
          <Button variant="outline" size="sm" onClick={refetchAll} disabled={refreshing}>{t("refresh")}</Button>
        </div>
      )}

      {/* 主工作区：宽屏左右 Master-Detail 分栏，窄屏单列列表 + 右侧滑出 Sheet */}
      <div
        ref={split.container}
        className="flex min-h-72 grow basis-0 overflow-hidden"
        style={{ "--task-list-width": `${split.width}px` } as CSSProperties}
      >
        {/* 左栏：筛选头 + 高密度任务流 + 底部分页 */}
        <section
          className={cn(
            "relative flex min-h-0 min-w-0 flex-col",
            showInspector
              ? "shrink-0 border-r lg:w-[min(var(--task-list-width),52%)]"
              : "flex-1",
          )}
        >
          {/* 任务流主列表 */}
          <ListScroll key={listScope} className="flex-1" aria-busy={loading || refreshing}>
            {loading && runs.length === 0 ? (
              <PageLoading className="min-h-56" />
            ) : runs.length === 0 ? (
              <div className="flex h-full min-h-56 flex-col items-center justify-center gap-3 p-8 text-center">
                <div className="flex size-8 items-center justify-center text-muted-foreground">
                  <Inbox className="size-5" />
                </div>
                <p className="text-sm text-muted-foreground">{runsQuery.error ? t("loadFailed") : t("empty")}</p>
                {hasActiveFilters ? (
                  <Button type="button" variant="outline" size="sm" onClick={resetAllFilters}>
                    {t("resetFilters")}
                  </Button>
                ) : null}
              </div>
            ) : timelineMode ? (
              <div className="space-y-3 p-2.5">
                {groupRunsIntoTimeline(runs, previewStore.task_overlays).map((group) => (
                  <section key={group.key} className="overflow-hidden rounded-lg border border-divider bg-card">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-divider bg-muted/30 px-3 py-2 text-xs">
                      <div className="flex min-w-0 items-center gap-2">
                        <span className="truncate font-medium text-foreground">{group.label}</span>
                        <Badge variant={group.inferred ? "outline" : "secondary"} className="h-4 px-1.5 text-[10px] font-normal">
                          {group.inferred ? t("aiOps.timelineInferred") : t("aiOps.timelineExplicit")}
                        </Badge>
                      </div>
                      <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                        {t("aiOps.timelineStepCount", { count: group.runs.length })}
                      </span>
                    </div>
                    <div className="divide-y divide-divider">
                      {group.runs.map((run) => (
                        <TaskRunRow
                          key={run.id}
                          run={run}
                          isSelected={effectiveSelectedRunId === run.id && (!isWideSplit || !inspectorCollapsed)}
                          pendingAction={pendingActions[run.id]}
                          openDetails={openDetails}
                          runAction={runAction}
                          formatTimestamp={formatTimestamp}
                          formatShortTimestamp={formatShortTimestamp}
                        />
                      ))}
                    </div>
                  </section>
                ))}
              </div>
            ) : (
              <div className="divide-y divide-divider">
                {runs.map(run => (
                  <TaskRunRow
                    key={run.id}
                    run={run}
                    isSelected={effectiveSelectedRunId === run.id && (!isWideSplit || !inspectorCollapsed)}
                    pendingAction={pendingActions[run.id]}
                    openDetails={openDetails}
                    runAction={runAction}
                    formatTimestamp={formatTimestamp}
                    formatShortTimestamp={formatShortTimestamp}
                  />
                ))}
              </div>
            )}
          </ListScroll>

          <TablePagination
            className="px-2.5 pt-2 pb-1"
            page={page}
            totalPages={totalPages}
            totalItems={totalRuns}
            pageSize={pageSize}
            onPageChange={changePage}
            onPageSizeChange={size => { changePage(); setPageSize(size) }}
          />

          {/* 宽屏可拖拽分栏手柄 */}
          {showInspector ? (
            <div
              role="separator"
              aria-orientation="vertical"
              tabIndex={0}
              aria-label={t("resizeSplitPane")}
              aria-valuemin={SPLIT_MIN_WIDTH}
              aria-valuemax={SPLIT_MAX_WIDTH}
              aria-valuenow={split.width}
              className="absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize touch-none transition-colors hover:bg-primary/20 focus-visible:bg-primary/25 focus-visible:outline-none lg:block"
              {...split.handle}
            />
          ) : null}
        </section>

        {/* 右栏：宽屏常驻实时检查器 */}
        {showInspector ? (
          <aside className="hidden min-h-0 min-w-0 flex-1 flex-col lg:flex">
            {renderInspectorPanel(() => {
              setInspectorCollapsed(true)
              requestAnimationFrame(() => reopenInspectorRef.current?.focus({ preventScroll: true }))
            })}
          </aside>
        ) : null}
      </div>
    </div>
  )

  return (
    <>
      {confirmDialog}
      <FileSnapshotRestoreDialog open={snapshotsOpen} onOpenChange={setSnapshotsOpen} />
      {!hidePageHeader ? <PageHeader title={t("title")} /> : null}
      <DashboardPageContent className="min-h-0 gap-3 overflow-y-auto scrollbar-custom">
        {schedulesContent ? (
          <Tabs value={currentTab} onValueChange={handleTabChange} className="flex min-h-0 flex-1 flex-col">
            <TabsList variant="underline">
              <TabsTrigger value="runs">{t("runsTab")}</TabsTrigger>
              <TabsTrigger value="schedules">{t("schedulesTab")}</TabsTrigger>
            </TabsList>

            <TabsContent value="runs" className="mt-2 min-h-0 flex-1 flex-col data-[state=active]:flex">
              {runsContent}
            </TabsContent>

            <TabsContent value="schedules" forceMount={visitedSchedules || undefined} className="mt-2 min-h-0 flex-1 flex-col overflow-y-auto data-[state=active]:flex data-[state=inactive]:hidden">
              {schedulesContent}
            </TabsContent>
          </Tabs>
        ) : (
          runsContent
        )}
      </DashboardPageContent>

      {/* 窄屏自动切换为右侧滑出抽屉，不遮挡居中弹窗 */}
      <Sheet
        open={currentTab === "runs" && !isWideSplit && selectedRunId !== null}
        onOpenChange={(open) => {
          if (open) return
          setSelectedRunId(null)
          clearRequestedRun()
        }}
      >
        <SheetContent
          side="right"
          showCloseButton={false}
          className="flex w-[min(640px,96vw)] flex-col gap-0 p-0 sm:max-w-2xl"
        >
          <SheetTitle className="sr-only">{selected?.run.title || t("viewDetails")}</SheetTitle>
          <SheetDescription className="sr-only">
            {selected ? formatTaskResourcePreview(selected.run, t) : t("loading")}
          </SheetDescription>
          {renderInspectorPanel(() => {
            setSelectedRunId(null)
            clearRequestedRun()
          })}
        </SheetContent>
      </Sheet>
    </>
  )
}

const TaskRunRow = memo(function TaskRunRow({
  run, isSelected, pendingAction, openDetails, runAction, formatTimestamp, formatShortTimestamp,
}: {
  run: TaskRun
  isSelected: boolean
  pendingAction?: "cancel" | "retry"
  openDetails: (id: string) => void
  runAction: (action: "cancel" | "retry", run: TaskRun) => void
  formatTimestamp: (value: string) => string
  formatShortTimestamp: (value: string) => string
}) {
  const { t } = useTranslation("taskCenter")
  const active = isTaskActive(run.status)
  const duration = !active && formatRunDuration(run.started_at, run.finished_at)
  const hasBytes = run.bytes_total > 0 || run.bytes_processed > 0
  const title = formatTaskListTitle(run, t)
  const resource = formatTaskResourcePreview(run, t)
  const type = formatTaskTypeLabel(run.task_type, t)
  const facts = [
    resource !== "—" && resource !== title && resource,
    run.client_name ? `MCP · ${run.client_name}` : run.trigger_type !== "manual" && triggerTypeLabel(run.trigger_type, t),
    type.toLowerCase() !== title.toLowerCase() && !resource.startsWith(type + " · ") && type,
    hasBytes ? formatBytesString(run.bytes_total > 0 ? run.bytes_total : run.bytes_processed)
      : run.total_count > 1 ? t("targetsProgress", { success: run.success_count, total: run.total_count }) : "",
  ].filter((value): value is string => typeof value === "string" && Boolean(value))
  const canCancel = run.cancelable && (run.status === "queued" || run.status === "running")
  const canRetry = run.retryable && ["failed", "partial_success", "canceled", "timeout"].includes(run.status)

  return (
    <div
      className={cn(
        "relative flex items-start gap-2.5 px-2.5 py-3 text-left transition-colors hover:bg-surface-hover focus-within:bg-surface-hover",
        isSelected && "bg-surface-selected hover:bg-surface-selected focus-within:bg-surface-selected before:absolute before:inset-y-2 before:left-0 before:w-0.5 before:rounded-r-md before:bg-muted-foreground/60",
      )}
    >
      <TaskTypeAvatar taskType={run.task_type} active={active} size="md" />

      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5">
          <button type="button" title={run.title} aria-current={isSelected ? "true" : undefined}
            className={cn(
              "block w-full min-w-0 cursor-pointer truncate text-left text-sm font-medium after:absolute after:inset-0 [overflow-wrap:anywhere] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-ring",
              (run.task_type === "command" || run.task_type === "command_execute") && "font-mono text-[13px] leading-5",
            )}
            onClick={() => openDetails(run.id)}>
            {title}
          </button>
        </div>

        {facts.length > 0 && (
          <div className="mt-0.5 flex min-w-0 items-center gap-1.5 overflow-hidden text-xs leading-5 text-muted-foreground dark:text-detail-foreground">
            {facts.map((value, index) => (
              <span key={index} className="flex min-w-0 items-baseline gap-1.5">
                {index > 0 && <span aria-hidden="true" className="shrink-0">·</span>}
                <span className="truncate tabular-nums" title={value}>{value}</span>
              </span>
            ))}
          </div>
        )}

        {active ? (
          <div className="mt-1.5 flex items-center gap-2">
            <Progress aria-label={t("detailProgress")} value={run.progress} className="h-1 flex-1" />
            <span className="w-8 text-right font-mono text-xs tabular-nums text-muted-foreground dark:text-detail-foreground">
              <RollingNumber value={run.progress} />%
            </span>
          </div>
        ) : run.status !== "succeeded" && run.error_message ? (
          <p className="mt-1 truncate text-xs text-destructive/90" title={run.error_message}>
            {run.error_message}
          </p>
        ) : null}
      </div>

      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <div className="flex items-center gap-1">
          {canCancel ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="relative z-[1] size-7 text-muted-foreground hover:text-destructive"
              disabled={Boolean(pendingAction)}
              title={t("cancelTask")}
              aria-label={t("cancelTask")}
              onClick={(event) => {
                event.stopPropagation()
                void runAction("cancel", run)
              }}
            >
              {pendingAction === "cancel" ? <Loader2 className="size-3 animate-spin" /> : <CircleStop className="size-3.5" />}
            </Button>
          ) : canRetry ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="relative z-[1] size-7 text-muted-foreground hover:text-foreground"
              disabled={Boolean(pendingAction)}
              title={t("retryTask")}
              aria-label={t("retryTask")}
              onClick={(event) => {
                event.stopPropagation()
                void runAction("retry", run)
              }}
            >
              {pendingAction === "retry" ? <Loader2 className="size-3 animate-spin" /> : <RotateCcw className="size-3.5" />}
            </Button>
          ) : null}
          <TaskStatusPill status={run.status} t={t} compact />
        </div>
        <div className="flex flex-wrap items-baseline justify-end gap-x-2 gap-y-0.5 text-xs tabular-nums text-muted-foreground">
          <time dateTime={run.created_at} title={formatTimestamp(run.created_at)} className="whitespace-nowrap">
            {formatShortTimestamp(run.created_at)}
          </time>
          {duration && <span className="hidden whitespace-nowrap sm:inline">{duration}</span>}
        </div>
      </div>
    </div>
  )
})

function useMediaQuery(query: string): boolean {
  const [matches, setMatches] = useState(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return true
    return window.matchMedia(query).matches
  })

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return
    const media = window.matchMedia(query)
    const update = () => setMatches(media.matches)
    update()
    media.addEventListener("change", update)
    return () => media.removeEventListener("change", update)
  }, [query])

  return matches
}

function useSplitListWidth() {
  const container = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; width: number } | null>(null)
  const [width, setWidth] = useState(() => {
    if (typeof window === "undefined") return SPLIT_DEFAULT_WIDTH
    try {
      const saved = Number(window.localStorage.getItem(SPLIT_STORAGE_KEY))
      return saved >= SPLIT_MIN_WIDTH && saved <= SPLIT_MAX_WIDTH ? saved : SPLIT_DEFAULT_WIDTH
    } catch {
      return SPLIT_DEFAULT_WIDTH
    }
  })

  const clamp = (value: number) => {
    const containerWidth = container.current?.clientWidth ?? Infinity
    const maxForContainer = Number.isFinite(containerWidth)
      ? Math.max(SPLIT_MIN_WIDTH, Math.min(containerWidth - 360, containerWidth * 0.52))
      : SPLIT_MAX_WIDTH
    return Math.round(Math.max(SPLIT_MIN_WIDTH, Math.min(SPLIT_MAX_WIDTH, maxForContainer, value)))
  }

  const commit = (value: number) => {
    setWidth(value)
    try {
      window.localStorage.setItem(SPLIT_STORAGE_KEY, String(value))
    } catch {
      // ignore storage errors
    }
  }

  const handle = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.clientX, width: clamp(width) }
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (start.current) setWidth(clamp(start.current.width + event.clientX - start.current.x))
    },
    onPointerUp: () => {
      if (!start.current) return
      start.current = null
      commit(width)
    },
    onPointerCancel: () => {
      start.current = null
    },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.key === "ArrowLeft" ? -20 : event.key === "ArrowRight" ? 20 : 0
      if (!step) return
      event.preventDefault()
      commit(clamp(width + step))
    },
  }

  return { container, width, handle }
}

interface TimelineGroup {
  key: string
  label: string
  inferred: boolean
  runs: TaskRunSummary[]
}

const INFERRED_WINDOW_MS = 15 * 60 * 1000

function groupRunsIntoTimeline(
  runs: TaskRunSummary[],
  overlays: Record<string, { operation_id?: string; client_label?: string }>,
): TimelineGroup[] {
  const groups: TimelineGroup[] = []
  const explicitMap = new Map<string, TimelineGroup>()

  for (const run of runs) {
    const overlay = overlays[run.id]
    const explicitId = overlay?.operation_id || run.operation_id
    const actor = run.client_name || overlay?.client_label || run.trigger_type
    const serverLabel = run.server_name || run.server_id || "workspace"

    if (explicitId) {
      const key = `explicit:${actor}:${explicitId}`
      let group = explicitMap.get(key)
      if (!group) {
        group = {
          key,
          label: `${actor} · ${serverLabel} (${explicitId.slice(0, 8)})`,
          inferred: false,
          runs: [],
        }
        explicitMap.set(key, group)
        groups.push(group)
      }
      group.runs.push(run)
      continue
    }

    // Inferred visual clustering: same actor + same server within 15-minute window.
    const ts = Date.parse(run.created_at) || 0
    const match = groups.find((item) => {
      if (!item.inferred) return false
      const head = item.runs[0]
      const headActor = head.client_name || overlays[head.id]?.client_label || head.trigger_type
      const headServer = head.server_name || head.server_id || "workspace"
      const headTs = Date.parse(head.created_at) || 0
      return headActor === actor && headServer === serverLabel && Math.abs(headTs - ts) <= INFERRED_WINDOW_MS
    })
    if (match) {
      match.runs.push(run)
    } else {
      groups.push({
        key: `inferred:${run.id}`,
        label: `${actor} · ${serverLabel}`,
        inferred: true,
        runs: [run],
      })
    }
  }
  return groups
}
