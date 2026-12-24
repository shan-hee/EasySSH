import { ListScroll } from "@/components/ui/scroll-area"
import { useCallback, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { TableColumnVisibility } from "@/components/ui/column-visibility"
import { FileText, Plus, Power, PowerOff, Sparkles } from "lucide-react"
import { NLScheduleDialog } from "@/components/ai-mcp/nl-schedule-dialog"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"

import { useClientAuth } from "@/components/client-auth-provider"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { PageHeader } from "@/components/page-header"
import { Button } from "@/components/ui/button"
import { DataTable } from "@/components/ui/data-table"
import { DataTableToolbar } from "@/components/ui/data-table-toolbar"
import { DataTableFacetedFilter } from "@/components/ui/data-table-faceted-filter"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { SearchInput } from "@/components/ui/input"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { useSystemConfig } from "@/hooks/use-system-config"
import {
  scheduledTasksApi, scriptsApi, serversApi, transferJobsApi,
  type ScheduledTask, type Script,
} from "@/lib/api"
import { isApiError } from "@/lib/api-client"
import { readCatalog } from "@/lib/paged-catalog"
import { scriptsCatalogQueryOptions } from "@/lib/dashboard-query-options"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { loadAllServers } from "@/lib/server-utils"
import { DEFAULT_TABLE_PAGE_SIZE, MAX_TABLE_PAGE_SIZE } from "@/lib/table-pagination"
import { cn } from "@/lib/utils"
import { openWorkspaceTask } from "@/lib/workspace-task-navigation"
import { formatInTimezone, getEffectiveLocale, getEffectiveTimezone } from "@/utils/datetime"
import { createScheduledTaskColumns } from "./automation/schedules/components/scheduled-task-columns"
import { ScheduledTaskDialog, type ScheduledTaskDialogTask } from "./automation/schedules/components/scheduled-task-dialog"

type ScheduledPayload = {
  server_id?: string
  source_path?: string
  target_path?: string
  staged_job_id?: string
  retention_days?: number
}

function taskDraft(timezone: string, task?: ScheduledTask): ScheduledTaskDialogTask {
  let payload: ScheduledPayload = {}
  if (task?.payload_json) {
    try {
      payload = JSON.parse(task.payload_json) ?? {}
    } catch {
      // Preserve editable fields even if an earlier client saved an invalid transfer payload.
    }
  }
  return {
    task_name: task?.task_name ?? "",
    description: task?.description ?? "",
    task_type: task?.task_type ?? "command",
    command: task?.command ?? "",
    script_id: task?.script_id ?? null,
    cron_expression: task?.cron_expression ?? "",
    timezone: task?.timezone || timezone || "Asia/Shanghai",
    enabled: task?.enabled ?? true,
    server_ids: task?.server_ids ?? [],
    sftp_server_id: payload.server_id || task?.server_ids?.[0] || "",
    sftp_source_path: payload.source_path ?? "",
    sftp_target_path: payload.target_path || "/",
    sftp_retention_days: payload.retention_days || 3,
    sftp_upload_file: null,
    sftp_staged_job_id: payload.staged_job_id ?? "",
  }
}

type Filter = "all" | "upcoming" | "attention" | "enabled" | "disabled"

export default function AutomationSchedulesPage({
  embedded = false,
  aiAvailable,
  onViewRuns,
}: {
  embedded?: boolean
  aiAvailable: boolean
  onViewRuns?: (task: ScheduledTask) => void
}) {
  const { ready } = useAuthReady()
  const { user } = useClientAuth()
  const { data: config } = useSystemConfig()
  const locale = getEffectiveLocale(user, config || null)
  const timezone = getEffectiveTimezone(user, config || null)
  const { t } = useTranslation("automationSchedules")
  const { t: common } = useTranslation("common")
  const { confirm, confirmDialog } = useConfirmDialog()
  const queryClient = useQueryClient()
  const [initial, setInitial] = useState<ScheduledTaskDialogTask | null>(null)
  const [draft, setDraft] = useState<ScheduledTaskDialogTask | null>(null)
  const [editingId, setEditingId] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [batching, setBatching] = useState(false)
  const [pendingId, setPendingId] = useState<string | null>(null)
  const [picker, setPicker] = useState(false)
  const [nlOpen, setNlOpen] = useState(false)
  const [scriptSearch, setScriptSearch] = useState("")
  const [search, setSearch] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(DEFAULT_TABLE_PAGE_SIZE)
  const [types, setTypes] = useState<string[]>([])
  const [filter, setFilter] = useState<Filter>("all")

  const schedules = useQuery({
    queryKey: queryKeys.scheduledTasks.administration,
    queryFn: ({ signal }) => readCatalog(
      page => scheduledTasksApi.list({ page, limit: MAX_TABLE_PAGE_SIZE }), signal,
    ),
    enabled: ready,
  })
  // Do not hold the schedule list hostage to a host or script picker failure.
  const servers = useQuery({
    queryKey: queryKeys.scripts.servers,
    queryFn: () => loadAllServers(params => serversApi.list(params)),
    enabled: ready && !!draft,
  })
  const scripts = useQuery({
    ...scriptsCatalogQueryOptions(queryClient, scriptsApi),
    enabled: ready && draft?.task_type === "script",
  })

  const formatDate = useCallback((value?: string) => (
    value ? formatInTimezone(value, { second: undefined }, locale, timezone) : "—"
  ), [locale, timezone])
  const tasks = useMemo(() => {
    const term = search.trim().toLowerCase()
    const result = (schedules.data ?? []).filter(task => {
      if (term && ![task.task_name, task.description, task.cron_expression].some(value => value?.toLowerCase().includes(term))) return false
      if (types.length && !types.includes(task.task_type)) return false
      if (filter === "enabled") return task.enabled
      if (filter === "upcoming") return task.enabled && Boolean(task.next_run_at)
      if (filter === "attention") return task.last_status === "failed" || task.last_status === "unknown"
      if (filter === "disabled") return !task.enabled
      return true
    })
    return filter === "upcoming"
      ? result.sort((a, b) => Date.parse(a.next_run_at || "") - Date.parse(b.next_run_at || ""))
      : result
  }, [filter, schedules.data, search, types])

  const edit = useCallback((task?: ScheduledTask) => {
    setEditingId(task?.id ?? null)
    const value = taskDraft(timezone, task)
    setInitial(value)
    setDraft(value)
  }, [timezone])

  async function closeEditor() {
    if (saving) return
    if (JSON.stringify(initial) !== JSON.stringify(draft) && !await confirm({
      title: t("discardDraft"), description: t("discardDescription"), confirmText: t("discard"), variant: "destructive",
    })) return
    setDraft(null)
    setInitial(null)
  }

  function choose(script: Script) {
    if (draft) setDraft({ ...draft, task_type: "script", command: script.content, script_id: script.id })
    setPicker(false)
  }

  async function save() {
    if (!draft || saving) return
    const upload = draft.task_type === "sftp_upload"
    const download = draft.task_type === "sftp_download"
    const transfer = upload || download
    const file = draft.sftp_upload_file
    let stagedId = draft.sftp_staged_job_id
    let createdId: string | undefined
    setSaving(true)
    try {
      if (upload && file) {
        const staged = await transferJobsApi.createBackgroundUpload({
          serverId: draft.sftp_server_id,
          targetPath: draft.sftp_target_path,
          file,
          name: t("stagingTitle", { name: draft.task_name }),
          description: draft.description || undefined,
          retentionDays: draft.sftp_retention_days,
          deferStart: true,
        })
        createdId = staged.id
        stagedId = staged.id
      }
      const payload = transfer ? {
        staged_job_id: upload ? stagedId : undefined,
        server_id: draft.sftp_server_id,
        target_path: upload ? draft.sftp_target_path : undefined,
        source_path: download ? draft.sftp_source_path : undefined,
        retention_days: draft.sftp_retention_days,
        name: draft.task_name,
        description: draft.description || undefined,
      } : undefined
      const request = {
        task_name: draft.task_name.trim(),
        task_type: draft.task_type,
        command: transfer || (editingId && draft.task_type === "script") ? undefined : draft.command || undefined,
        script_id: draft.task_type === "script" ? draft.script_id || undefined : undefined,
        payload_json: payload ? JSON.stringify(payload) : undefined,
        server_ids: transfer ? [draft.sftp_server_id] : draft.server_ids,
        cron_expression: draft.cron_expression.trim(),
        timezone: draft.timezone,
        enabled: draft.enabled,
        description: draft.description || undefined,
      }
      if (editingId) await scheduledTasksApi.update(editingId, request)
      else await scheduledTasksApi.create(request)
      createdId = undefined
      setDraft(null)
      setInitial(null)
      toast.success(t(editingId ? "toastUpdateSuccess" : "toastCreateSuccess"))
      void schedules.refetch()
    } catch (error) {
      if (createdId) {
        try {
          await transferJobsApi.delete(createdId)
        } catch (cleanup) {
          if (!isApiError(cleanup) || cleanup.status !== 404) toast.warning(t("cleanupFailed"))
        }
      }
      toast.error(getErrorMessage(error, t(editingId ? "toastUpdateFailed" : "toastCreateFailed")))
    } finally {
      setSaving(false)
    }
  }

  const { refetch: refreshSchedules } = schedules
  const busy = Boolean(pendingId) || batching
  const act = useCallback(async (task: ScheduledTask, action: "delete" | "trigger" | "toggle") => {
    if (busy) return
    const { id, enabled } = task
    if (action !== "toggle" && !await confirm({
      title: task.task_name,
      description: t(action === "delete" ? "toastDeleteConfirm" : "triggerConfirm"),
      confirmText: t(action === "delete" ? "actionDelete" : "actionImmediateRun"),
      variant: action === "delete" ? "destructive" : "default",
    })) return
    setPendingId(id)
    try {
      if (action === "delete") {
        await scheduledTasksApi.delete(id)
        toast.success(t("toastDeleteSuccess"))
      } else if (action === "toggle") {
        await scheduledTasksApi.toggle(id, !enabled)
        toast.success(t(enabled ? "toastToggleDisabled" : "toastToggleEnabled"))
      } else {
        const result = await scheduledTasksApi.trigger(id)
        void queryClient.invalidateQueries({ queryKey: queryKeys.taskCenter.root })
        const runId = result?.task_run_id
        toast.success(t("toastTriggerSuccess"), runId ? {
          action: { label: t("toastTriggerViewRun"), onClick: () => openWorkspaceTask(runId) },
        } : undefined)
      }
      await refreshSchedules()
    } catch (error) {
      const key = action === "delete" ? "toastDeleteFailed" : action === "toggle" ? "toastToggleFailed" : "toastTriggerFailed"
      toast.error(getErrorMessage(error, t(key)))
    } finally {
      setPendingId(null)
    }
  }, [busy, confirm, queryClient, refreshSchedules, t])

  async function changeSchedules(tasks: ScheduledTask[], enabled: boolean, complete: (remaining?: ScheduledTask[]) => void) {
    const changes = tasks.filter(task => task.enabled !== enabled)
    if (pendingId || batching || !changes.length) return
    const action = t(enabled ? "batchEnable" : "batchDisable")
    if (!await confirm({
      title: t("batchConfirm", { action, count: changes.length }),
      description: (
        <ListScroll className="max-h-[40dvh]" tabIndex={0}>
          <ul className="space-y-1 [overflow-wrap:anywhere]">
            {changes.map(task => <li key={task.id}>{task.task_name}</li>)}
          </ul>
        </ListScroll>
      ),
      confirmText: action,
    })) return

    setBatching(true)
    const failed: ScheduledTask[] = []
    const progress = toast.loading(action)
    try {
      for (const [index, task] of changes.entries()) {
        toast.loading(`${action} · ${index + 1} / ${changes.length}`, { id: progress })
        try {
          await scheduledTasksApi.toggle(task.id, enabled)
        } catch {
          failed.push(task)
        }
      }
      await schedules.refetch()
      complete(failed)
      if (failed.length) {
        toast.error(t("batchFailed", { count: failed.length, total: changes.length }), {
          id: progress, description: failed.length <= 3 ? failed.map(task => task.task_name).join(", ") : undefined,
        })
      } else {
        toast.success(t("batchDone", { count: changes.length }), { id: progress })
      }
    } finally {
      setBatching(false)
    }
  }

  const columns = useMemo(() => createScheduledTaskColumns(t, {
    onToggle: task => void act(task, "toggle"),
    onTrigger: task => void act(task, "trigger"),
    onEdit: edit,
    onDelete: task => void act(task, "delete"),
    busy,
    onViewRuns,
    formatDate,
  }), [act, busy, edit, formatDate, onViewRuns, t])
  const hasFilters = Boolean(search || types.length || filter !== "all")
  const choices: { value: Filter; label: string }[] = [
    { value: "all", label: t("all") },
    { value: "upcoming", label: t("upcoming") },
    { value: "attention", label: t("statsAttention") },
    { value: "enabled", label: t("statusEnabled") },
    { value: "disabled", label: t("statusDisabled") },
  ]
  const pickerItems = (scripts.data ?? []).filter(script =>
    [script.name, script.description].some(value => value?.toLowerCase().includes(scriptSearch.trim().toLowerCase())),
  )
  const Body = embedded ? "div" : DashboardPageContent
  return (
    <>
      {confirmDialog}
      <NLScheduleDialog
        open={aiAvailable && nlOpen}
        onOpenChange={setNlOpen}
        onApplyToEditor={(generated) => {
          const nextDraft = {
            ...taskDraft(timezone),
            task_name: generated.task_name,
            description: generated.description,
            cron_expression: generated.cron_expression,
            command: generated.command,
            task_type: "command" as const,
          }
          setEditingId(null)
          setInitial(nextDraft)
          setDraft(nextDraft)
        }}
      />
      {!embedded && <PageHeader title={t("pageTitle")} />}
      <Body className={cn("min-h-auto gap-3", embedded && "flex min-w-0 flex-1 flex-col")}>
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
          <div role="group" aria-label={t("statusFilterPlaceholder")} className="flex flex-wrap gap-1">
            {choices.map(item => (
              <Button key={item.value} size="sm" variant={item.value === filter ? "secondary" : "ghost"}
                aria-pressed={item.value === filter} onClick={() => { setPage(1); setFilter(item.value) }}>
                {item.label}
              </Button>
            ))}
          </div>
          <div className="flex items-center gap-2">
            {aiAvailable ? (
              <Button size="sm" variant="outline" onClick={() => setNlOpen(true)}>
                <Sparkles className="size-3.5" />
                {t("nlSchedule.openButton")}
              </Button>
            ) : null}
            <Button size="sm" onClick={() => edit()}><Plus />{t("newTask")}</Button>
          </div>
        </div>
        {schedules.error && (
          <p role="alert" className="text-sm text-negative">{getErrorMessage(schedules.error, t("toastLoadFailed"))}</p>
        )}
        <DataTable
          data={tasks} columns={columns} loading={schedules.isPending}
          emptyMessage={hasFilters ? common("tableFilterEmpty") : t("emptyAll")}
          selection={{
            tableId: "schedules",
            scope: JSON.stringify([filter, search, types]),
            rowId: task => task.id,
            rowLabel: task => task.task_name,
            busy,
            actions: (selected, complete) => [true, false].map(enabled => ({
              label: t(enabled ? "batchEnable" : "batchDisable"),
              icon: enabled ? Power : PowerOff,
              disabled: selected.every(task => task.enabled === enabled),
              onSelect: () => changeSchedules(selected, enabled, complete),
            })),
          }}
          pageSize={pageSize}
          currentPage={Math.min(page, Math.max(1, Math.ceil(tasks.length / pageSize)))}
          onPageChange={setPage}
          onPageSizeChange={size => { setPageSize(size); setPage(1) }}
          onRowClick={batching ? undefined : edit}
          toolbar={(table, multiSelect) => (
            <DataTableToolbar onRefresh={() => refreshSchedules({ cancelRefetch: false })}
              filterSlot={(
                <>
                  <SearchInput className="h-8 w-full sm:w-64" aria-label={t("searchPlaceholder")}
                    placeholder={t("searchPlaceholder")} value={search} onChange={event => { setPage(1); setSearch(event.target.value) }} />
                  <DataTableFacetedFilter title={t("typeFilterPlaceholder")} values={types} onValuesChange={values => { setPage(1); setTypes(values) }}
                    options={[
                      { label: t("typeCommand"), value: "command" },
                      { label: t("typeScript"), value: "script" },
                      { label: t("typeSftpUpload"), value: "sftp_upload" },
                      { label: t("typeSftpDownload"), value: "sftp_download" },
                    ]} />
                  {hasFilters && (
                    <Button size="sm" variant="ghost" onClick={() => {
                      setPage(1); setFilter("all"); setSearch(""); setTypes([])
                    }}>{common("tableClearFilters")}</Button>
                  )}
                </>
              )}>
              {multiSelect}
              <TableColumnVisibility table={table} labels={{
                task_type: t("tableColType"),
                cron_expression: t("tableColCron"),
                last_run_at: t("tableColLastRun"),
                next_run_at: t("tableColNextRun"),
                run_count: t("tableColRunCount"),
                success_rate: t("tableColSuccessRate"),
              }} />
            </DataTableToolbar>
          )}
        />
      </Body>
      {draft && (
        <ScheduledTaskDialog
          open mode={editingId ? "edit" : "create"} task={draft} onTaskChange={setDraft} t={t}
          onOpenChange={open => { if (!open) void closeEditor() }}
          servers={servers.data ?? []} scripts={scripts.data ?? []}
          loading={servers.isPending || (draft.task_type === "script" && scripts.isPending)}
          loadError={Boolean(servers.error || (draft.task_type === "script" && scripts.error))}
          onRetry={() => {
            if (servers.error) void servers.refetch()
            if (draft.task_type === "script" && scripts.error) void scripts.refetch()
          }}
          saving={saving} onSubmit={save}
          onOpenScriptLibrary={() => { setScriptSearch(""); setPicker(true) }}
        />
      )}
      <Dialog open={picker} onOpenChange={setPicker}>
        <DialogContent dismissOnEscape className="flex flex-col sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{t("scriptLibraryTitle")}</DialogTitle>
            <DialogDescription className="sr-only">{t("scriptLibraryDescription")}</DialogDescription>
          </DialogHeader>
          <SearchInput aria-label={t("scriptLibrarySearchPlaceholder")} placeholder={t("scriptLibrarySearchPlaceholder")}
            className="h-9" value={scriptSearch} onChange={event => setScriptSearch(event.target.value)} />
          <ListScroll className="max-h-[52dvh]" contentClassName="divide-y divide-divider">
            {scripts.isPending ? <p role="status">{t("loading")}</p> : scripts.error ? (
              <Button variant="outline" onClick={() => void scripts.refetch()}>{common("retry")}</Button>
            ) : !pickerItems.length ? (
              <p className="py-6 text-center text-sm text-muted-foreground">{t("scriptLibraryEmpty")}</p>
            ) : pickerItems.map(script => (
              <button key={script.id} type="button" onClick={() => choose(script)}
                className="flex w-full min-w-0 items-start gap-3 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
                <FileText className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{script.name}</span>
                  <span className="block truncate text-xs text-muted-foreground">{script.description || script.tags?.join(" · ")}</span>
                  <code className="mt-1 line-clamp-2 whitespace-pre-wrap break-all text-xs">{script.content}</code>
                </span>
              </button>
            ))}
          </ListScroll>
        </DialogContent>
      </Dialog>
    </>
  )
}
