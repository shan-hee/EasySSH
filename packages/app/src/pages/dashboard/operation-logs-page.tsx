import { ActivityLinks } from "@/components/activity/activity-links"
import { ActivityOverview } from "@/components/activity/activity-overview"
import * as React from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import {
  Download,
  FileText,
  History,
  Rocket,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { useSearchParams } from "react-router-dom"
import { PageHeader } from "@/components/page-header"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { getErrorMessage } from "@/lib/error-utils"
import { DataTable, DEFAULT_TABLE_PAGE_SIZE } from "@/components/ui/data-table"
import { DataTableToolbar } from "@/components/ui/data-table-toolbar"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { LogsClient } from "@/components/logs/logs-client"
import { logsApi } from "@/lib/api/logs"
import {
  deduplicateOperationRecords,
  formatReadableResourceSubtitle,
  formatSourceLabel,
  resolveHumanActionLabel,
  resolveRecordDisplayTitle,
} from "@/lib/log-presentation"
import {
  operationRecordsApi,
  type OperationRecordCategory,
  type OperationRecordListParams,
  type OperationRecordStatus,
  type OperationRecordSummary,
  type OperationRecordType,
} from "@/lib/api/operation-records"
import { serversApi } from "@/lib/api/servers"
import { useAuthReady } from "@/hooks/use-auth-ready"
import {
  InlineStatusBadge,
  LogColumns,
  LogLoadError,
  LogPayload,
} from "@/components/logs/log-dashboard-widgets"
import {
  LogFilterBar,
  createLogFilters,
  useLogServerOptions,
  type LogFilterValues,
  type ServerFilterOption,
} from "@/components/logs/log-server-filters"
import {
  LogDetailItem,
  LogFilesCell,
  LogProgressCell,
  LogSortHeader,
  LogStatusCell,
  LogTimestamp,
  defaultLogSort,
  downloadLogsJson,
  formatLogBytes,
  formatLogDuration,
  formatLogTime,
  useLogClock,
  nextLogSort,
  type LogSortState,
} from "@/components/logs/log-table-parts"
import { operationRecordsQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { operationRecordDetailPreview } from "@/pages/dashboard/operation-record-utils"
import { PageLoading } from "@/components/page-loading"

function createDefaultFilters(type?: OperationRecordType): LogFilterValues {
  return createLogFilters(type ? [type] : [])
}

function isOperationRecordType(value: string | null): value is OperationRecordType {
  return value === "connection" || value === "transfer" || value === "execution" || value === "audit"
}

function typeIcon(type: OperationRecordType) {
  if (type === "connection") return History
  if (type === "transfer") return Upload
  if (type === "audit") return FileText
  return Rocket
}

function actionLabel(t: (key: string) => string, action: string) {
  const labels: Record<string, string> = {
    login: t("actionLogin"),
    logout: t("actionLogout"),
    ssh_connect: t("actionConnect"),
    ssh_disconnect: t("actionDisconnect"),
    ssh_session: t("actionSshSession"),
    sftp_upload: t("actionUpload"),
    sftp_download: t("actionDownload"),
    sftp_transfer: t("actionTransfer"),
    sftp_delete: t("actionDelete"),
    sftp_rename: t("actionRename"),
    sftp_mkdir: t("actionMkdir"),
    sftp_chmod: t("actionChmod"),
    upload: t("actionUpload"),
    download: t("actionDownload"),
    batch_download: t("actionBatchDownload"),
    transfer: t("actionTransfer"),
    monitoring_query: t("actionMonitoringQuery"),
    task_execute: t("actionTaskExecute"),
    server_create: t("actionServerCreate"),
    server_update: t("actionServerUpdate"),
    server_delete: t("actionServerDelete"),
    server_test: t("actionServerTest"),
    server_reorder: t("actionServerReorder"),
    user_create: t("actionUserCreate"),
    user_update: t("actionUserUpdate"),
    user_delete: t("actionUserDelete"),
    scheduled_task_create: t("actionScheduledTaskCreate"),
    scheduled_task_update: t("actionScheduledTaskUpdate"),
    scheduled_task_delete: t("actionScheduledTaskDelete"),
    scheduled_task_toggle: t("actionScheduledTaskToggle"),
    scheduled_task_trigger: t("actionScheduledTaskTrigger"),
    profile_update: t("actionProfileUpdate"),
    security_update: t("actionSecurityUpdate"),
    role_create: t("actionRoleCreate"),
    role_update: t("actionRoleUpdate"),
    role_delete: t("actionRoleDelete"),
    resource_grant: t("actionResourceGrant"),
    resource_revoke: t("actionResourceRevoke"),
    script_create: t("actionScriptCreate"),
    script_update: t("actionScriptUpdate"),
    script_delete: t("actionScriptDelete"),
    script_execute: t("actionScriptExecute"),
    system_settings_update: t("actionSystemSettingsUpdate"),
    security_settings_update: t("actionSecuritySettingsUpdate"),
    notification_settings_update: t("actionNotificationSettingsUpdate"),
    ai_config_update: t("actionAIConfigUpdate"),
    token_create: t("actionTokenCreate"),
    token_reveal: t("actionTokenReveal"),
    token_rotate: t("actionTokenRotate"),
    token_revoke: t("actionTokenRevoke"),
    create: t("actionCreate"),
    update: t("actionUpdate"),
    delete: t("actionDelete"),
  }
  return typeof labels[action] === "string" ? labels[action] : action
}

function filtersToParams(filters: LogFilterValues): Pick<OperationRecordListParams, "type" | "category" | "status" | "server_id" | "source" | "ip" | "keyword" | "start_date" | "end_date"> {
  return {
    server_id: filters.server_id || undefined,
    type: filters.type.length > 0 ? filters.type as OperationRecordType[] : undefined,
    category: filters.category.length > 0 ? filters.category as OperationRecordCategory[] : undefined,
    status: filters.status.length > 0 ? filters.status as OperationRecordStatus[] : undefined,
    source: filters.source.trim() || undefined,
    ip: filters.ip.trim() || undefined,
    keyword: filters.keyword.trim() || undefined,
    start_date: filters.start_date || undefined,
    end_date: filters.end_date || undefined,
  }
}

export default function OperationLogsPage() {
  const { t } = useTranslation("operationLogs")
  const { t: tLogs } = useTranslation("logsAudit")
  const [searchParams, setSearchParams] = useSearchParams()
  const activeTab = searchParams.get("tab") === "activity" ? "activity" : "operations"
  const actionParam = searchParams.get("action") || undefined

  const handleTabChange = (nextTab: string) => {
    const next = new URLSearchParams(searchParams)
    if (nextTab === "activity") {
      next.set("tab", "activity")
    } else {
      next.delete("tab")
      next.delete("action")
    }
    setSearchParams(next, { replace: true })
  }

  return (
    <>
      <PageHeader title={t("pageTitle")} />
      <DashboardPageContent className="min-h-auto gap-3 sm:gap-4">
        <Tabs value={activeTab} onValueChange={handleTabChange} className="flex min-h-0 flex-1 flex-col gap-3">
          <TabsList variant="underline" className="shrink-0">
            <TabsTrigger value="operations">{t("pageTitle")}</TabsTrigger>
            <TabsTrigger value="activity">{tLogs("logsPageTitle")}</TabsTrigger>
          </TabsList>
          <TabsContent value="operations" className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">
            <OperationLogsContent />
          </TabsContent>
          <TabsContent value="activity" className="flex min-h-0 flex-1 flex-col">
            <LogsClient embedded api={logsApi} servers={serversApi} defaultAction={actionParam} />
          </TabsContent>
        </Tabs>
      </DashboardPageContent>
    </>
  )
}

function OperationLogsContent() {
  const { t, i18n } = useTranslation("operationLogs")
  const queryClient = useQueryClient()
  const { locale, timeZone } = useLogClock()
  const [searchParams, setSearchParams] = useSearchParams()
  const { ready } = useAuthReady()
  const typeParam = searchParams.get("type")
  const initialType = isOperationRecordType(typeParam) ? typeParam : undefined
  const previousTypeParamRef = React.useRef<OperationRecordType | undefined>(initialType)
  const [appliedFilters, setAppliedFilters] = React.useState<LogFilterValues>(() => createDefaultFilters(initialType))
  const [sort, setSort] = React.useState<LogSortState>(defaultLogSort)
  const [page, setPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(DEFAULT_TABLE_PAGE_SIZE)
  const [selectedId, setSelectedId] = React.useState<string | null>(null)
  const [isDetailDialogOpen, setIsDetailDialogOpen] = React.useState(false)

  const typeLabels = React.useMemo<Record<OperationRecordType, string>>(() => ({
    connection: t("typeConnection"),
    transfer: t("typeTransfer"),
    execution: t("typeExecution"),
    audit: t("typeAudit"),
  }), [t])

  const categoryLabels = React.useMemo<Record<OperationRecordCategory, string>>(() => ({
    activity: t("categoryActivity"),
    audit: t("categoryAudit"),
  }), [t])

  const statusLabels = React.useMemo<Record<string, string>>(() => ({
    pending: t("statusPending"),
    running: t("statusRunning"),
    success: t("statusSuccess"),
    failure: t("statusFailure"),
    partial: t("statusPartial"),
    canceled: t("statusCanceled"),
    timeout: t("statusTimeout"),
    warning: t("statusWarning"),
    unknown: t("statusUnknown"),
  }), [t])

  const { options: serverOptions, serverNameMap, error: serverError, retry: retryServers } = useLogServerOptions(serversApi, ready)
  const filteredServer = React.useMemo(() => {
    const id = appliedFilters.server_id
    if (!id) return null
    return { id, name: serverOptions.find((option) => option.value === id)?.label ?? id }
  }, [appliedFilters.server_id, serverOptions])

  const queryParams = React.useMemo<OperationRecordListParams>(() => ({
    page,
    page_size: pageSize,
    ...filtersToParams(appliedFilters),
    ...sort,
  }), [appliedFilters, page, pageSize, sort])
  const recordsQuery = useQuery({
    ...operationRecordsQueryOptions(queryParams),
    enabled: ready,
    placeholderData: undefined,
    refetchInterval: (query) => {
      const data = query.state.data
      return data?.records.some((record) => record.status === "pending" || record.status === "running")
        ? 3_000
        : 60_000
    },
  })
  const detailQuery = useQuery({
    queryKey: queryKeys.logs.operationDetail(selectedId ?? "none"),
    queryFn: () => {
      if (!selectedId) throw new Error(t("detailLoadFailed"))
      return operationRecordsApi.getById(selectedId)
    },
    enabled: ready && isDetailDialogOpen && selectedId !== null,
    staleTime: 0,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === "pending" || status === "running" ? 3_000 : false
    },
  })
  const records = React.useMemo(
    () => deduplicateOperationRecords(recordsQuery.data?.records ?? [], serverNameMap, i18n.language),
    [i18n.language, recordsQuery.data?.records, serverNameMap],
  )
  const totalPages = Math.max(1, recordsQuery.data?.total_pages ?? 1)
  const totalRows = recordsQuery.data?.total ?? 0
  const loading = recordsQuery.isPending
  const refreshing = recordsQuery.isFetching && !recordsQuery.isPending

  React.useEffect(() => {
    if (recordsQuery.data && page > totalPages) setPage(totalPages)
  }, [recordsQuery.data, page, totalPages])

  React.useEffect(() => {
    if (previousTypeParamRef.current === initialType) return
    previousTypeParamRef.current = initialType
    const type = initialType ? [initialType] : []
    setAppliedFilters((current) => ({ ...current, type }))
    setPage(1)
    setSelectedId(null)
    setIsDetailDialogOpen(false)
  }, [initialType])

  const selectedSummary = React.useMemo(
    () => records.find((record) => record.id === selectedId) || null,
    [records, selectedId]
  )
  const selectedRecord = detailQuery.data ?? selectedSummary
  const detailPreviewValue = operationRecordDetailPreview(selectedRecord)

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage)
  }

  const handlePageSizeChange = (nextPageSize: number) => {
    setPageSize(nextPageSize)
    setPage(1)
  }

  const handleRefresh = () => {
    void recordsQuery.refetch()
    void queryClient.invalidateQueries({ queryKey: ["activityOverview"] })
    if (isDetailDialogOpen && selectedId) void detailQuery.refetch()
  }

  const handleApplyFilters = (values: LogFilterValues) => {
    setPage(1)
    setSelectedId(null)
    setIsDetailDialogOpen(false)
    setAppliedFilters(values)
    if (initialType && (values.type.length !== 1 || values.type[0] !== initialType)) {
      const next = new URLSearchParams(searchParams)
      next.delete("type")
      previousTypeParamRef.current = undefined
      setSearchParams(next, { replace: true })
    }
  }

  const handleSort = React.useCallback((field: string) => {
    setSort(nextLogSort(sort, field))
    setPage(1)
  }, [sort])

  const recordColumns = React.useMemo<ColumnDef<OperationRecordSummary>[]>(() => {
    const meta = (m: DataTableColumnMeta): DataTableColumnMeta => m
    return [
    {
      id: "created_at",
      accessorKey: "created_at",
      size: 128,
      minSize: 108,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnTime")} field="created_at" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <LogTimestamp value={row.original.created_at} />
      ),
    },
    {
      id: "status",
      accessorKey: "status",
      size: 108,
      minSize: 92,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnStatus")} field="status" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => {
        const retries = Math.max(0, (row.original.attempt ?? 1) - 1)
        return (
          <LogStatusCell
            label={statusLabels[row.original.status] ?? statusLabels.unknown}
            status={row.original.status}
            retries={retries}
            retryLabel={t("retryCount", { count: retries })}
          />
        )
      },
    },
    {
      id: "action",
      accessorKey: "action",
      size: 230,
      minSize: 170,
      meta: meta({ align: "left", grow: true }),
      header: () => <LogSortHeader label={t("columnAction")} field="action" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => {
        const record = row.original
        const TypeIcon = typeIcon(record.type)
        const mappedAction = actionLabel(t, record.action)
        const label = resolveRecordDisplayTitle(record, mappedAction, t("actionOther"), i18n.language)
        const subtitle = formatReadableResourceSubtitle(
          record.resource,
          label,
          record.server_name?.trim() ?? "",
          serverNameMap,
          i18n.language,
        )
        return (
          <div className="flex w-full min-w-0 items-center gap-2">
            <TypeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate font-medium" title={label}>{label}</div>
              {subtitle && (
                <div className="mt-0.5 truncate text-xs text-muted-foreground" title={subtitle}>{subtitle}</div>
              )}
            </div>
          </div>
        )
      },
    },
    {
      id: "server_name",
      accessorKey: "server_name",
      size: 132,
      minSize: 108,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnServer")} field="server_name" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <span className="block w-full truncate" title={row.original.server_name || undefined}>
          {row.original.server_name || "—"}
        </span>
      ),
    },
    {
      id: "username",
      accessorKey: "username",
      size: 112,
      minSize: 90,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnUser")} field="username" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => <span className="block truncate" title={row.original.username || undefined}>{row.original.username || "—"}</span>,
    },
    {
      id: "duration_ms",
      accessorKey: "duration_ms",
      size: 86,
      minSize: 72,
      meta: meta({ align: "right" }),
      header: () => <LogSortHeader label={t("columnDuration")} field="duration_ms" sort={sort} onSort={handleSort} align="right" />,
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatLogDuration(row.original.duration_ms)}</span>,
    },
    {
      id: "type",
      accessorKey: "type",
      size: 82,
      minSize: 68,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnType")} field="type" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <InlineStatusBadge label={typeLabels[row.original.type]} />
      ),
    },
    {
      id: "category",
      accessorKey: "category",
      size: 110,
      minSize: 90,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnCategory")} field="category" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <InlineStatusBadge label={categoryLabels[row.original.category]} />
      ),
    },
    {
      id: "source",
      accessorKey: "source",
      size: 120,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnSource")} field="source" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <span className="block truncate text-xs text-muted-foreground" title={row.original.source || undefined}>
          {formatSourceLabel(row.original.source, i18n.language)}
        </span>
      ),
    },
    {
      id: "ip",
      accessorKey: "ip",
      size: 196,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnIp")} field="ip" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => <span className="block truncate font-mono text-xs" title={row.original.ip || undefined}>{row.original.ip || "—"}</span>,
    },
    {
      id: "progress",
      accessorKey: "progress",
      size: 124,
      minSize: 108,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnProgress")} field="progress" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <LogProgressCell
          progress={row.original.progress}
          bytesProcessed={row.original.bytes_processed}
          bytesTotal={row.original.bytes_total}
          failed={row.original.status === "failure"}
        />
      ),
    },
    {
      id: "files",
      accessorKey: "total_count",
      size: 76,
      minSize: 64,
      meta: meta({ align: "left" }),
      header: t("columnFiles"),
      cell: ({ row }) => (
        <LogFilesCell
          total={row.original.total_count}
          success={row.original.success_count}
          failed={row.original.failure_count}
          failedLabel={t("filesFailed", { count: row.original.failure_count })}
        />
      ),
    },
    {
      id: "result",
      accessorFn: (record) => record.error_message || record.resource || record.source || "",
      size: 260,
      minSize: 220,
      meta: meta({ align: "left" }),
      header: t("columnResult"),
      cell: ({ row }) => {
        const result = row.original.error_message || row.original.resource || row.original.source || "—"
        return (
          <span className="block w-full truncate text-muted-foreground" title={result === "—" ? undefined : result}>
            {result}
          </span>
        )
      },
    },
  ]}, [categoryLabels, handleSort, i18n.language, serverNameMap, sort, statusLabels, t, typeLabels])

  const filterOptions = React.useMemo(() => {
    const typeOptions: ServerFilterOption[] = [
      { label: t("typeConnection"), value: "connection" },
      { label: t("typeTransfer"), value: "transfer" },
      { label: t("typeExecution"), value: "execution" },
      { label: t("typeAudit"), value: "audit" },
    ]
    const categoryOptions: ServerFilterOption[] = [
      { label: t("categoryActivity"), value: "activity" },
      { label: t("categoryAudit"), value: "audit" },
    ]
    const statusOptions: ServerFilterOption[] = (
      ["pending", "running", "success", "failure", "partial", "canceled", "timeout", "warning"] as const
    ).map((value) => ({ label: statusLabels[value], value }))
    return { typeOptions, categoryOptions, statusOptions }
  }, [statusLabels, t])

  return (
    <>
      <ActivityOverview server={filteredServer} hideRefresh />
      {serverError && (
        <LogLoadError message={t("serverOptionsFailed")} retry={() => void retryServers()} pending={false} />
      )}
      {recordsQuery.error && (
        <LogLoadError message={getErrorMessage(recordsQuery.error, t("loadFailed"))}
          retry={handleRefresh} pending={recordsQuery.isFetching} />
      )}

      <DataTable
        data={records}
        columns={recordColumns}
        loading={loading && records.length === 0}
        currentPage={page}
        pageCount={totalPages}
        pageSize={pageSize}
        totalRows={totalRows}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
        emptyMessage={t("empty")}
        density="standard"
        getRowId={row => row.id}
        initialColumnVisibility={{ category: false, source: false, ip: false, result: false, username: false }}
        onRowClick={(record) => {
          setSelectedId(record.id)
          setIsDetailDialogOpen(true)
        }}
        getRowClassName={(record) => (
          selectedRecord?.id === record.id ? "bg-surface-selected hover:bg-surface-selected" : undefined
        )}
        toolbar={(table) => (
          <DataTableToolbar
            filterSlot={
              <LogFilterBar
                key={JSON.stringify(appliedFilters)}
                applied={appliedFilters}
                onApply={handleApplyFilters}
                onReset={() => handleApplyFilters(createLogFilters())}
                {...filterOptions}
                serverOptions={serverOptions}
                t={t}
              />
            }
            onRefresh={handleRefresh}
            isRefreshing={refreshing}
          >
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("lastUpdated", { time: recordsQuery.dataUpdatedAt ? formatLogTime(new Date(recordsQuery.dataUpdatedAt).toISOString(), locale, timeZone) : "—" })}
            </span>
            <LogColumns table={table} t={t} />
            <Button variant="outline" size="sm" disabled={!records.length || recordsQuery.isPending} onClick={() => downloadLogsJson(records, "operation-records")} className="h-8">
              <Download />
              {t("exportCurrentPage")}
            </Button>
          </DataTableToolbar>
        )}
      />

      <Dialog open={isDetailDialogOpen} onOpenChange={(open) => {
        setIsDetailDialogOpen(open)
        if (!open) {
          setSelectedId(null)
        }
      }}>
        <DialogContent dismissOnEscape className="flex max-h-[90dvh] min-w-0 flex-col sm:max-w-3xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">
              {selectedRecord
                ? resolveRecordDisplayTitle(selectedRecord, actionLabel(t, selectedRecord.action), t("detailTitle"), i18n.language)
                : t("detailTitle")}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                {selectedRecord ? <>
                  <InlineStatusBadge label={statusLabels[selectedRecord.status] ?? statusLabels.unknown} status={selectedRecord.status} />
                  <span className="font-mono text-xs [overflow-wrap:anywhere]">ID: {selectedRecord.id}</span>
                </> : <span>{t("empty")}</span>}
              </div>
            </DialogDescription>
          </DialogHeader>
          {detailQuery.error && (
            <LogLoadError message={getErrorMessage(detailQuery.error, t("detailLoadFailed"))}
              retry={() => void detailQuery.refetch()} pending={detailQuery.isFetching} />
          )}
          {selectedRecord ? (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-2 scrollbar-custom">
              <ActivityLinks sourceTable={selectedRecord.source_table} sourceId={selectedRecord.source_id} resources={selectedRecord.resources} />
              <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <LogDetailItem label={t("columnTime")} value={<LogTimestamp value={selectedRecord.created_at} inline />} />
                <LogDetailItem label={t("columnType")} value={typeLabels[selectedRecord.type]} />
                <LogDetailItem label={t("columnCategory")} value={categoryLabels[selectedRecord.category]} />
                <LogDetailItem label={t("columnAction")} value={resolveHumanActionLabel(selectedRecord.action, actionLabel(t, selectedRecord.action), i18n.language)} />
                {selectedRecord.username && <LogDetailItem label={t("columnUser")} value={selectedRecord.username} />}
                {selectedRecord.server_name && <LogDetailItem label={t("columnServer")} value={selectedRecord.server_name} />}
                {selectedRecord.source && <LogDetailItem label={t("columnSource")} value={formatSourceLabel(selectedRecord.source, i18n.language)} />}
                {selectedRecord.ip && <LogDetailItem label={t("columnIp")} value={selectedRecord.ip} />}
                <LogDetailItem label={t("columnDuration")} value={formatLogDuration(selectedRecord.duration_ms)} />
                {selectedRecord.started_at && selectedRecord.started_at !== selectedRecord.created_at && <LogDetailItem label={t("detailStartedAt")} value={<LogTimestamp value={selectedRecord.started_at} inline />} />}
                {selectedRecord.finished_at && <LogDetailItem label={t("detailFinishedAt")} value={<LogTimestamp value={selectedRecord.finished_at} inline />} />}
                {(selectedRecord.bytes_total > 0 || selectedRecord.bytes_processed > 0) && (
                  <LogDetailItem label={t("detailTraffic")} value={selectedRecord.bytes_total > 0
                    ? `${formatLogBytes(selectedRecord.bytes_processed)} / ${formatLogBytes(selectedRecord.bytes_total)}`
                    : formatLogBytes(selectedRecord.bytes_processed)} />
                )}
              </div>
              <LogPayload
                key={selectedId ?? "none"}
                title={t(`detailPreview${selectedRecord.type.charAt(0).toUpperCase()}${selectedRecord.type.slice(1)}`)}
                value={detailPreviewValue}
                loading={detailQuery.isPending}
                copyLabel={t("copy")}
                copyFailed={t("copyFailed")}
              />
            </div>
          ) : detailQuery.isPending ? (
            <PageLoading className="min-h-56" />
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">{t("empty")}</div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
