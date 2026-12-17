import { ActivityLinks } from "@/components/activity/activity-links"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef, Row } from "@tanstack/react-table"
import { Download } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useAuthReady } from "@/hooks/use-auth-ready"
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
import type {
  AuditLog,
  AuditLogListParams,
  AuditLogStatus,
  AuditLogSummary,
} from "@/lib/log-types"
import { DataTable, DEFAULT_TABLE_PAGE_SIZE } from "@/components/ui/data-table"
import { DataTableToolbar } from "@/components/ui/data-table-toolbar"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"
import {
  InlineStatusBadge,
  LogColumns,
  LogLoadError,
  LogPayload,
} from "./log-dashboard-widgets"
import { auditLogDetailPreview } from "./audit-log-utils"
import {
  LogFilterBar,
  createLogFilters,
  useLogServerOptions,
  type LogFilterValues,
  type LogServersApi,
  type ServerFilterOption,
} from "./log-server-filters"
import {
  LogDetailItem,
  LogFilesCell,
  LogProgressCell,
  LogSortHeader,
  LogStatusCell,
  LogTimestamp,
  defaultLogSort,
  downloadLogsJson,
  formatLogDuration,
  formatLogTime,
  useLogClock,
  nextLogSort,
  type LogSortState,
} from "./log-table-parts"
import { queryKeys } from "@/lib/query-keys"
import { auditLogsQueryOptions } from "@/lib/dashboard-query-options"
import {
  deduplicateAuditLogs,
  formatSourceLabel,
  isOpaqueIdentifier,
  resolveHumanActionLabel,
  resolveServerIdsInText,
} from "@/lib/log-presentation"

interface LogsClientProps {
  defaultAction?: string
  desktopMode?: boolean
  /** 嵌入统一审计页签时跳过外层 DashboardPageContent 包装 */
  embedded?: boolean
  /** 渲染在说明行上方的统计概览，与表格共用同一内容画布与滚动容器；参数为表格当前生效的服务器筛选。 */
  overview?: (context: { server: { id: string; name: string } | null }) => React.ReactNode
  /** 服务器筛选的数据源。 */
  servers: LogServersApi
  api: {
    list: (params?: AuditLogListParams) => Promise<{
      logs: AuditLogSummary[]
      total: number
      page: number
      page_size: number
      total_pages: number
    }>
    getById: (id: string) => Promise<AuditLog>
  }
}

const defaultFilters = createLogFilters()

// 单机桌面端没有多用户、来源与 IP；服务器、进度与文件统计目前只有桌面端活动记录提供。
const webOnlyColumns = ["category", "username", "source", "ip"]
const desktopOnlyColumns = ["server_name", "progress", "files"]

function actionLabel(t: (key: string) => string, action: string) {
  const labels: Record<string, string> = {
    login: t("actionLogin"),
    logout: t("actionLogout"),
    ssh_connect: t("actionConnect"),
    ssh_disconnect: t("actionDisconnect"),
    sftp_upload: t("actionUpload"),
    sftp_download: t("actionDownload"),
    sftp_transfer: t("actionTransfer"),
    sftp_delete: t("actionDelete"),
    sftp_rename: t("actionRename"),
    sftp_mkdir: t("actionMkdir"),
    sftp_chmod: t("actionChmod"),
    monitoring_query: t("actionMonitoringQuery"),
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
    audit_logs_cleanup: t("actionAuditLogsCleanup"),
    connect: t("actionConnect"),
    disconnect: t("actionDisconnect"),
    upload: t("actionUpload"),
    download: t("actionDownload"),
    delete: t("actionDelete"),
    create: t("actionCreate"),
    update: t("actionUpdate"),
  }
  return typeof labels[action] === "string" ? labels[action] : action
}

function statusLabel(t: (key: string) => string, status: AuditLogStatus) {
  if (status === "success") return t("filterStatusSuccessLabel")
  if (status === "warning") return t("filterStatusWarningLabel")
  if (status === "pending") return t("statusPending")
  if (status === "running") return t("statusRunning")
  if (status === "partial") return t("statusPartial")
  if (status === "canceled") return t("statusCanceled")
  if (status === "timeout") return t("statusTimeout")
  return t(status === "failure" ? "filterStatusFailureLabel" : "statusUnknown")
}

function typeLabel(t: (key: string) => string, type?: AuditLogSummary["type"]) {
  if (type === "connection") return t("typeConnection")
  if (type === "transfer") return t("typeTransfer")
  if (type === "execution") return t("typeExecution")
  if (type === "audit") return t("typeAudit")
  return "-"
}

function categoryLabel(t: (key: string) => string, category?: AuditLogSummary["category"]) {
  if (category === "activity") return t("categoryActivity")
  if (category === "audit") return t("categoryAudit")
  return "-"
}

function detailTitle(t: (key: string) => string, type?: AuditLogSummary["type"]) {
  if (type === "connection") return t("detailTitleConnection")
  if (type === "transfer") return t("detailTitleTransfer")
  if (type === "execution") return t("detailTitleExecution")
  if (type === "audit") return t("detailTitleAudit")
  return t("logDetailsTitle")
}

function auditLogSummaryPreview(log: AuditLogSummary | null) {
  if (!log) return "-"
  return log.error_msg || log.resource || "-"
}

function filtersToParams(filters: LogFilterValues): Pick<AuditLogListParams, "type" | "category" | "status" | "server_id" | "source" | "ip" | "keyword" | "start_date" | "end_date"> {
  return {
    server_id: filters.server_id || undefined,
    type: filters.type.length > 0 ? filters.type as AuditLogListParams["type"] : undefined,
    category: filters.category.length > 0 ? filters.category as AuditLogListParams["category"] : undefined,
    status: filters.status.length > 0 ? filters.status : undefined,
    source: filters.source.trim() || undefined,
    ip: filters.ip.trim() || undefined,
    keyword: filters.keyword.trim() || undefined,
    start_date: filters.start_date || undefined,
    end_date: filters.end_date || undefined,
  }
}

export function LogsClient({ defaultAction, desktopMode = false, embedded = false, overview, servers, api }: LogsClientProps) {
  const { ready } = useAuthReady()
  const { t, i18n } = useTranslation("logsAudit")
  const { locale, timeZone } = useLogClock()
  const [page, setPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(DEFAULT_TABLE_PAGE_SIZE)
  const [selectedLogId, setSelectedLogId] = React.useState<string | null>(null)
  const [isDetailDialogOpen, setIsDetailDialogOpen] = React.useState(false)
  const [appliedFilters, setAppliedFilters] = React.useState<LogFilterValues>(defaultFilters)
  const [sort, setSort] = React.useState<LogSortState>(defaultLogSort)
  const { options: serverOptions, serverNameMap, error: serverError, retry: retryServers } = useLogServerOptions(servers, ready)
  const filteredServer = React.useMemo(() => {
    const id = appliedFilters.server_id
    if (!id) return null
    return { id, name: serverOptions.find((option) => option.value === id)?.label ?? id }
  }, [appliedFilters.server_id, serverOptions])
  const queryParams = React.useMemo<AuditLogListParams>(() => ({
    page,
    page_size: pageSize,
    action: defaultAction,
    ...filtersToParams(appliedFilters),
    ...sort,
  }), [appliedFilters, defaultAction, page, pageSize, sort])
  const logsQuery = useQuery({
    ...auditLogsQueryOptions(queryParams, api),
    enabled: ready,
    placeholderData: undefined,
    refetchInterval: (query) => (
      query.state.data?.logs.some((log) => log.status === "pending" || log.status === "running")
        ? 3_000
        : 60_000
    ),
  })
  const detailQuery = useQuery({
    queryKey: queryKeys.logs.auditDetail(selectedLogId ?? "none"),
    queryFn: () => {
      if (!selectedLogId) throw new Error(t("detailLoadFailed"))
      return api.getById(selectedLogId)
    },
    enabled: ready && isDetailDialogOpen && selectedLogId !== null,
    staleTime: 0,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === "pending" || status === "running" ? 3_000 : false
    },
  })
  const logs = React.useMemo(
    () => deduplicateAuditLogs(logsQuery.data?.logs ?? [], serverNameMap, i18n.language),
    [i18n.language, logsQuery.data?.logs, serverNameMap],
  )
  const totalPages = Math.max(1, logsQuery.data?.total_pages ?? 1)
  const totalRows = logsQuery.data?.total ?? 0
  const initialLoading = logsQuery.isPending
  const tableLoading = logsQuery.isFetching && !logsQuery.isPending

  React.useEffect(() => {
    if (logsQuery.data && page > totalPages) setPage(totalPages)
  }, [logsQuery.data, page, totalPages])

  const selectedSummary = React.useMemo(
    () => logs.find((log) => log.id === selectedLogId) || null,
    [logs, selectedLogId]
  )
  const selectedLog = detailQuery.data ?? selectedSummary
  const detailPreviewValue = auditLogDetailPreview(detailQuery.data)

  const handleRefresh = () => {
    void logsQuery.refetch()
    if (isDetailDialogOpen && selectedLogId) void detailQuery.refetch()
  }

  const handlePageChange = (nextPage: number) => {
    setPage(nextPage)
  }

  const handlePageSizeChange = (nextSize: number) => {
    setPageSize(nextSize)
    setPage(1)
  }

  const handleApplyFilters = (values: LogFilterValues) => {
    setPage(1)
    setSelectedLogId(null)
    setIsDetailDialogOpen(false)
    setAppliedFilters(values)
  }

  const handleSort = React.useCallback((field: string) => {
    setSort(nextLogSort(sort, field))
    setPage(1)
    setSelectedLogId(null)
    setIsDetailDialogOpen(false)
  }, [sort])

  const logColumns = React.useMemo<ColumnDef<AuditLogSummary>[]>(() => {
    const meta = (m: DataTableColumnMeta): DataTableColumnMeta => m
    return [
    {
      id: "created_at",
      accessorKey: "created_at",
      size: 132,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnTime")} field="created_at" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <LogTimestamp value={row.original.created_at} />
      ),
    },
    {
      id: "status",
      accessorKey: "status",
      size: 130,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnStatus")} field="status" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const retries = Math.max(0, (row.original.attempt ?? 1) - 1)
        return (
          <LogStatusCell
            label={statusLabel(t, row.original.status)}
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
      size: 192,
      minSize: 148,
      meta: meta({ align: "left", grow: true }),
      header: () => <LogSortHeader label={t("columnAction")} field="action" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const action = row.original.action
        const mapped = actionLabel(t, action)
        const label = resolveHumanActionLabel(action, mapped, i18n.language)
        return <span className="block truncate font-medium" title={label === action ? action : label}>{label === action ? t("actionOther") : label}</span>
      },
    },
    {
      id: "resource",
      accessorKey: "resource",
      size: 210,
      minSize: 120,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnResource")} field="resource" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const raw = row.original.resource?.trim() ?? ""
        const explicitServer = row.original.server_name?.trim() ?? ""
        let display = "—"
        if (raw) {
          const withServers = resolveServerIdsInText(raw, serverNameMap, i18n.language)
          if (withServers !== raw) {
            display = withServers
          } else if (isOpaqueIdentifier(raw)) {
            display = explicitServer || "—"
          } else {
            const humanResource = resolveHumanActionLabel(raw, actionLabel(t, raw), i18n.language)
            const humanAction = resolveHumanActionLabel(row.original.action, actionLabel(t, row.original.action), i18n.language)
            if (humanResource === humanAction) {
              display = explicitServer || formatSourceLabel(row.original.source, i18n.language)
            } else {
              display = humanResource || raw
            }
          }
        } else if (explicitServer) {
          display = explicitServer
        }
        return (
          <span className="block w-full truncate" title={raw || explicitServer || undefined}>
            {display}
          </span>
        )
      },
    },
    {
      id: "server_name",
      accessorKey: "server_name",
      size: 120,
      minSize: 100,
      meta: meta({ align: "left" }),
      header: t("columnServer"),
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <span className="block w-full truncate" title={row.original.server_name || undefined}>
          {row.original.server_name || "—"}
        </span>
      ),
    },
    {
      id: "username",
      accessorKey: "username",
      size: 110,
      minSize: 90,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnUser")} field="username" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => <span className="block truncate" title={row.original.username || undefined}>{row.original.username || "—"}</span>,
    },
    {
      id: "duration",
      accessorKey: "duration",
      size: 90,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnDuration")} field="duration_ms" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <span className="whitespace-nowrap font-mono text-xs">
          {formatLogDuration(row.original.duration)}
        </span>
      ),
    },
    {
      id: "type",
      accessorKey: "type",
      size: 90,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnType")} field="type" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <InlineStatusBadge
          label={typeLabel(t, row.original.type)}
        />
      ),
    },
    {
      id: "category",
      accessorKey: "category",
      size: 100,
      minSize: 90,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnCategory")} field="category" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <InlineStatusBadge
          label={categoryLabel(t, row.original.category)}
        />
      ),
    },
    {
      id: "source",
      accessorKey: "source",
      size: 128,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnSource")} field="source" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <span className="block truncate text-xs text-muted-foreground" title={row.original.source || undefined}>
          {formatSourceLabel(row.original.source, i18n.language)}
        </span>
      ),
    },
    {
      id: "ip",
      accessorKey: "ip",
      size: 196,
      minSize: 100,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnIp")} field="ip" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <span className="block truncate font-mono text-xs" title={row.original.ip || undefined}>{row.original.ip || "—"}</span>
      ),
    },
    {
      id: "progress",
      accessorKey: "progress",
      size: 150,
      minSize: 130,
      meta: meta({ align: "left" }),
      header: t("columnProgress"),
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <LogProgressCell
          progress={row.original.progress ?? 0}
          bytesProcessed={row.original.bytes_processed}
          bytesTotal={row.original.bytes_total}
          failed={row.original.status === "failure"}
        />
      ),
    },
    {
      id: "files",
      accessorKey: "total_count",
      size: 90,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: t("columnFiles"),
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <LogFilesCell
          total={row.original.total_count}
          success={row.original.success_count}
          failed={row.original.failure_count}
          failedLabel={t("filesFailed", { count: row.original.failure_count ?? 0 })}
        />
      ),
    },
    {
      id: "details",
      accessorFn: (log: AuditLogSummary) => log.error_msg || log.resource || log.source || "",
      size: 180,
      minSize: 150,
      meta: meta({ align: "left" }),
      header: t("columnDetails"),
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const details = row.original.error_msg || row.original.resource || row.original.source || "-"
        return (
          <span className="block w-full truncate text-muted-foreground" title={details === "-" ? undefined : details}>
            {details}
          </span>
        )
      },
    },
  ].filter((column) => !(desktopMode ? webOnlyColumns : desktopOnlyColumns).includes(column.id ?? ""))
  }, [desktopMode, handleSort, i18n.language, serverNameMap, sort, t])

  const filterOptions = React.useMemo(() => {
    const typeOptions: ServerFilterOption[] = [
      { label: t("typeConnection"), value: "connection" },
      { label: t("typeTransfer"), value: "transfer" },
      { label: t("typeExecution"), value: "execution" },
      ...(desktopMode ? [] : [{ label: t("typeAudit"), value: "audit" }]),
    ]
    const categoryOptions: ServerFilterOption[] | undefined = desktopMode ? undefined : [
      { label: t("categoryActivity"), value: "activity" },
      { label: t("categoryAudit"), value: "audit" },
    ]
    const statusOptions: ServerFilterOption[] = [
      { label: t("statusPending"), value: "pending" },
      { label: t("statusRunning"), value: "running" },
      { label: t("filterStatusSuccessLabel"), value: "success" },
      { label: t("filterStatusFailureLabel"), value: "failure" },
      { label: t("statusPartial"), value: "partial" },
      { label: t("statusCanceled"), value: "canceled" },
      { label: t("statusTimeout"), value: "timeout" },
      { label: t("filterStatusWarningLabel"), value: "warning" },
    ]
    return { typeOptions, categoryOptions, statusOptions }
  }, [desktopMode, t])

  const content = (
    <>
      {overview?.({ server: filteredServer })}
      {serverError && (
        <LogLoadError message={t("serverOptionsFailed")} retry={() => void retryServers()} pending={false} />
      )}
      {logsQuery.error && (
        <LogLoadError message={getErrorMessage(logsQuery.error, t("toastLoadFailed"))}
          retry={handleRefresh} pending={logsQuery.isFetching} />
      )}

      <DataTable
        data={logs}
        columns={logColumns}
        loading={initialLoading && logs.length === 0}
        currentPage={page}
        pageCount={totalPages}
        pageSize={pageSize}
        totalRows={totalRows}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
        emptyMessage={t("emptyMessage")}
        density="standard"
        getRowId={row => row.id}
        initialColumnVisibility={{ category: false, source: false, ip: false, details: false, username: false }}
        onRowClick={(log) => {
          setSelectedLogId(log.id)
          setIsDetailDialogOpen(true)
        }}
        getRowClassName={(log) => (
          selectedSummary?.id === log.id ? "bg-surface-selected hover:bg-surface-selected" : undefined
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
                showOriginFilters={!desktopMode}
                t={t}
              />
            }
            onRefresh={handleRefresh}
            isRefreshing={tableLoading}
          >
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("lastUpdated", { time: logsQuery.dataUpdatedAt ? formatLogTime(new Date(logsQuery.dataUpdatedAt).toISOString(), locale, timeZone) : "—" })}
            </span>
            <LogColumns table={table} t={t} />
            <Button variant="outline" size="sm" disabled={!logs.length || logsQuery.isPending} onClick={() => downloadLogsJson(logs, "logs")} className="h-8">
              <Download />
              {t("exportCurrentPage")}
            </Button>
          </DataTableToolbar>
        )}
      />

      <Dialog open={isDetailDialogOpen} onOpenChange={(open) => {
        setIsDetailDialogOpen(open)
        if (!open) {
          setSelectedLogId(null)
        }
      }}>
        <DialogContent dismissOnEscape className="flex max-h-[90dvh] min-w-0 flex-col sm:max-w-3xl">
          <DialogHeader className="shrink-0">
            <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">
              {selectedLog?.action
                ? resolveHumanActionLabel(selectedLog.action, actionLabel(t, selectedLog.action), i18n.language)
                : detailTitle(t, selectedLog?.type)}
            </DialogTitle>
            <DialogDescription asChild>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                {selectedLog ? <>
                  <InlineStatusBadge label={statusLabel(t, selectedLog.status)} status={selectedLog.status} />
                  <span className="font-mono text-xs [overflow-wrap:anywhere]">ID: {selectedLog.id}</span>
                </> : <span>{t("emptyMessage")}</span>}
              </div>
            </DialogDescription>
          </DialogHeader>
          {detailQuery.error && (
            <LogLoadError message={getErrorMessage(detailQuery.error, t("detailLoadFailed"))}
              retry={() => void detailQuery.refetch()} pending={detailQuery.isFetching} />
          )}
          {selectedLog ? (
            <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-1 py-2 scrollbar-custom">
              <ActivityLinks sourceTable={selectedLog.source_table} sourceId={selectedLog.source_id} resources={selectedLog.resources} />
              <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <LogDetailItem label={t("columnTime")} value={<LogTimestamp value={selectedLog.created_at} inline />} />
                <LogDetailItem label={t("columnType")} value={typeLabel(t, selectedLog.type)} />
                {selectedLog.resource && <LogDetailItem label={t("columnResource")} value={resolveServerIdsInText(selectedLog.resource, serverNameMap, i18n.language) || selectedLog.resource} />}
                {selectedLog.source && <LogDetailItem label={t("columnSource")} value={formatSourceLabel(selectedLog.source, i18n.language)} />}
                <LogDetailItem label={t("columnDuration")} value={formatLogDuration(selectedLog.duration)} />
                <LogDetailItem label={t("columnServer")} value={selectedLog.server_name || (selectedLog.server_id ? serverNameMap.get(selectedLog.server_id) ?? selectedLog.server_id : "—")} />
                {selectedLog.error_msg && <LogDetailItem label={t("detailError")} value={selectedLog.error_msg} />}
                {detailQuery.data?.user_agent && <LogDetailItem label={t("detailUserAgent")} value={detailQuery.data.user_agent} />}
                {!desktopMode ? (
                  <>
                    {selectedLog.username && <LogDetailItem label={t("columnUser")} value={selectedLog.username} />}
                    {selectedLog.ip && <LogDetailItem label={t("columnIp")} value={selectedLog.ip} />}
                    <LogDetailItem label={t("columnCategory")} value={categoryLabel(t, selectedLog.category)} />
                  </>
                ) : null}
              </div>
              <LogPayload
                key={selectedLogId ?? "none"}
                title={t("detailPayloadTitle")}
                value={detailPreviewValue || auditLogSummaryPreview(selectedSummary)}
                loading={detailQuery.isPending}
                copyLabel={t("copy")}
                copyFailed={t("copyFailed")}
              />
            </div>
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">{t("emptyMessage")}</div>
          )}
        </DialogContent>
      </Dialog>
    </>
  )

  if (embedded) {
    return <div className="flex min-h-0 flex-1 flex-col gap-3 sm:gap-4">{content}</div>
  }

  return (
    // 内容画布填满可视高度，剩余高度交给表格行区域；固定部分本身放不下时才由外层页面滚动。
    <DashboardPageContent className="min-h-auto gap-3 sm:gap-4">
      {content}
    </DashboardPageContent>
  )
}
