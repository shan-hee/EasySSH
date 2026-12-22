import { useCopySelection } from "@/components/ui/table-selection"
import { downloadJson } from "@/lib/download-json"
import { ListScroll } from "@/components/ui/scroll-area"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import { actionLabel } from "@/components/logs/action-label"
import { resourceLabel } from "@/lib/resource-label"
import { ActivityLinks } from "@/components/activity/activity-links"

import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef, Row } from "@tanstack/react-table"
import {
  ChevronDown,
  ChevronUp,
  Download,
  FileText,
  History,
  PanelTopClose,
  PanelTopOpen,
  Rocket,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Button } from "@/components/ui/button"
import { Collapsible, CollapsibleContent } from "@/components/ui/collapsible"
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
import { TablePagination } from "@/components/ui/table-pagination"
import { DataTableToolbar } from "@/components/ui/data-table-toolbar"
import type { DataTableColumnMeta } from "@/components/ui/column-meta"
import {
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
  formatLogDuration,
  formatLogTime,
  useLogClock,
  nextLogSort,
  type LogSortState,
} from "./log-table-parts"
import { queryKeys } from "@/lib/query-keys"
import { auditLogsQueryOptions } from "@/lib/dashboard-query-options"
import { cn } from "@/lib/utils"

interface LogsClientProps {
  defaultAction?: string
  desktopMode?: boolean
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

// 单机桌面端没有多用户与 IP；来源用于区分桌面端本地操作与各本地 MCP 客户端。
const webOnlyColumns = ["category", "username", "ip"]
const desktopOnlyColumns = ["server_name", "progress", "files"]

function formatLogSource(t: (key: string) => string, source?: string) {
  const value = source?.trim()
  if (!value) return "—"
  if (value === "desktop") return t("sourceDesktop")
  if (value.toLowerCase().startsWith("mcp:")) {
    const client = value.slice(4).trim()
    return client ? `MCP · ${client}` : "MCP"
  }
  if (value.toLowerCase() === "mcp") return "MCP"
  return value
}

function logTypeIcon(type?: AuditLogSummary["type"]) {
  if (type === "connection") return History
  if (type === "transfer") return Upload
  if (type === "audit") return FileText
  return Rocket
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

export function LogsClient({ defaultAction, desktopMode = false, overview, servers, api }: LogsClientProps) {
  const { ready } = useAuthReady()
  const { t } = useTranslation("logsAudit")
  const { t: common } = useTranslation("common")
  const copySelection = useCopySelection()
  const { locale, timeZone } = useLogClock()
  const [page, setPage] = React.useState(1)
  const [pageSize, setPageSize] = React.useState(DEFAULT_TABLE_PAGE_SIZE)
  const [selectedLogId, setSelectedLogId] = React.useState<string | null>(null)
  const [isDetailDialogOpen, setIsDetailDialogOpen] = React.useState(false)
  const [overviewOpen, setOverviewOpen] = React.useState(true)
  const [appliedFilters, setAppliedFilters] = React.useState<LogFilterValues>(defaultFilters)
  const [sort, setSort] = React.useState<LogSortState>(defaultLogSort)
  const { options: serverOptions, error: serverError, retry: retryServers } = useLogServerOptions(servers, ready)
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
    category: desktopMode ? undefined : "audit",
    ...sort,
  }), [appliedFilters, desktopMode, defaultAction, page, pageSize, sort])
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
  const logs = React.useMemo(() => logsQuery.data?.logs ?? [], [logsQuery.data?.logs])
  const totalPages = Math.max(1, logsQuery.data?.total_pages ?? 1)
  const totalRows = logsQuery.data?.total ?? 0
  const initialLoading = logsQuery.isPending

  React.useEffect(() => {
    if (logsQuery.data && page > totalPages) setPage(totalPages)
  }, [logsQuery.data, page, totalPages])

  const selectedIndex = React.useMemo(
    () => (selectedLogId ? logs.findIndex((log) => log.id === selectedLogId) : -1),
    [logs, selectedLogId],
  )
  const selectedSummary = selectedIndex >= 0 ? logs[selectedIndex] : null
  const selectedLog = detailQuery.data ?? selectedSummary
  const detailPreviewValue = auditLogDetailPreview(detailQuery.data)

  // Step through records with ArrowUp / ArrowDown while inspecting a log detail dialog.
  React.useEffect(() => {
    if (!isDetailDialogOpen || selectedIndex < 0) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229 || event.metaKey || event.ctrlKey || event.altKey) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "PRE")) return
      if (event.key === "ArrowUp" && selectedIndex > 0) {
        event.preventDefault()
        setSelectedLogId(logs[selectedIndex - 1].id)
      } else if (event.key === "ArrowDown" && selectedIndex < logs.length - 1) {
        event.preventDefault()
        setSelectedLogId(logs[selectedIndex + 1].id)
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [isDetailDialogOpen, logs, selectedIndex])

  const handleRefresh = () => Promise.all([
    logsQuery.refetch({ cancelRefetch: false }),
    isDetailDialogOpen && selectedLogId && detailQuery.refetch({ cancelRefetch: false }),
  ])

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

  const handleQuickSource = (sourceValue: string) => {
    handleApplyFilters({ ...appliedFilters, source: sourceValue })
  }

  const handleSort = React.useCallback((field: string) => {
    setSort(nextLogSort(sort, field))
    setPage(1)
    setSelectedLogId(null)
    setIsDetailDialogOpen(false)
  }, [sort])

  const openLogDetail = React.useCallback((log: AuditLogSummary) => {
    setSelectedLogId(log.id)
    setIsDetailDialogOpen(true)
  }, [])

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
      size: 120,
      minSize: 105,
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
      size: 240,
      minSize: 180,
      meta: meta({ align: "left", grow: true }),
      header: () => <LogSortHeader label={t("columnAction")} field="action" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const log = row.original
        const action = log.action
        const mapped = actionLabel(t, action)
        const title = mapped === action ? action.replaceAll("_", " ") || t("actionOther") : mapped
        const subtitle = resourceLabel(log.resource)
        const showSubtitle = Boolean(subtitle && subtitle !== title && subtitle !== log.server_name)
        const Icon = logTypeIcon(log.type)
        return (
          <div className="flex w-full min-w-0 items-center gap-2">
            <Icon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate font-medium" title={title}>{title}</div>
              {showSubtitle ? (
                <div
                  className={cn(
                    "mt-0.5 truncate text-xs text-muted-foreground dark:text-detail-foreground",
                    (action === "command" || action === "execute_command") && "font-mono",
                  )}
                  title={subtitle}
                >
                  {subtitle}
                </div>
              ) : null}
            </div>
          </div>
        )
      },
    },
    {
      id: "server_name",
      accessorKey: "server_name",
      size: 138,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: t("columnServer"),
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const label = row.original.server_name || row.original.resources?.[0]?.name ||
          serverOptions.find((option) => option.value === row.original.server_id)?.label || "—"
        return (
          <span className="block w-full truncate" title={label === "—" ? undefined : label}>
            {label}
          </span>
        )
      },
    },
    {
      id: "source",
      accessorKey: "source",
      size: 136,
      minSize: 96,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnSource")} field="source" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const label = formatLogSource(t, row.original.source)
        return <span className="block truncate text-xs text-muted-foreground" title={label}>{label}</span>
      },
    },
    {
      id: "resource",
      accessorKey: "resource",
      size: 200,
      minSize: 120,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnResource")} field="resource" sort={sort} onSort={handleSort} />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => {
        const log = row.original
        const label = resourceLabel(log.resource) || log.server_name || log.resources?.[0]?.name ||
          serverOptions.find(option => option.value === log.server_id)?.label || formatLogSource(t, log.source) || "—"
        return <span className="block w-full truncate" title={label}>{label}</span>
      },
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
      size: 92,
      minSize: 80,
      meta: meta({ align: "right" }),
      header: () => <LogSortHeader label={t("columnDuration")} field="duration_ms" sort={sort} onSort={handleSort} align="right" />,
      cell: ({ row }: { row: Row<AuditLogSummary> }) => (
        <span className="whitespace-nowrap font-mono text-xs tabular-nums">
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
      size: 140,
      minSize: 120,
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
      size: 86,
      minSize: 76,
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
  }, [desktopMode, handleSort, serverOptions, sort, t])

  const filterOptions = React.useMemo(() => {
    const typeOptions: ServerFilterOption[] = desktopMode ? [
      { label: t("typeConnection"), value: "connection" },
      { label: t("typeTransfer"), value: "transfer" },
      { label: t("typeExecution"), value: "execution" },
    ] : []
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
    return { typeOptions, statusOptions }
  }, [desktopMode, t])

  const quickSourceValue = appliedFilters.source.trim().toLowerCase()

  return (
    // 内容画布填满可视高度，剩余高度交给表格行区域；固定部分本身放不下时才由外层页面滚动。
    <DashboardPageContent className="min-h-auto gap-3 sm:gap-4">
      {overview ? (
        <Collapsible open={overviewOpen} onOpenChange={setOverviewOpen} className="shrink-0">
          <CollapsibleContent>{overview({ server: filteredServer })}</CollapsibleContent>
        </Collapsible>
      ) : null}
      {serverError && (
        <LogLoadError message={t("serverOptionsFailed")} retry={() => void retryServers()} pending={false} />
      )}
      {logsQuery.error && (
        <LogLoadError message={getErrorMessage(logsQuery.error, t("toastLoadFailed"))}
          retry={handleRefresh} pending={logsQuery.isFetching} />
      )}

      {/* Desktop quick source filter pills */}
      {desktopMode ? (
        <div className="flex shrink-0 flex-wrap items-center gap-1" role="group" aria-label={t("columnSource")}>
          {([
            { value: "", label: t("sourceAll") },
            { value: "desktop", label: t("sourceDesktop") },
            { value: "mcp", label: t("sourceMcp") },
          ] as const).map((item) => {
            const active =
              item.value === ""
                ? quickSourceValue === ""
                : item.value === "mcp"
                  ? quickSourceValue.startsWith("mcp")
                  : quickSourceValue === item.value
            return (
              <Button
                key={item.value || "all"}
                type="button"
                size="sm"
                variant="ghost"
                aria-pressed={active}
                className="h-7 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
                onClick={() => handleQuickSource(item.value)}
              >
                {item.label}
              </Button>
            )
          })}
        </div>
      ) : null}

      <div className="hidden min-h-0 flex-1 flex-col md:flex">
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
          emptyMessage={t(desktopMode ? "emptyMessage" : "auditEmpty")}
          density="standard"
          selection={{
            tableId: desktopMode ? "desktop-activity" : "audit-logs",
            scope: JSON.stringify([appliedFilters, sort]),
            rowId: row => row.id,
            rowLabel: row => `${actionLabel(t, row.action)} · ${row.id}`,
            actions: selected => [
              { label: common("tableExportSelection"), icon: Download, onSelect: () => {
                downloadJson(selected, "logs-selected")
              } },
              copySelection(common("tableCopyIds"), selected.map(row => row.id)),
            ],
          }}
          initialColumnVisibility={{
            category: false,
            resource: !desktopMode,
            source: desktopMode,
            ip: false,
            type: false,
            duration: desktopMode,
            details: false,
          }}
          onRowClick={openLogDetail}
          getRowClassName={(log) => (
            selectedSummary?.id === log.id ? "bg-surface-selected hover:bg-surface-selected" : undefined
          )}
          toolbar={(table, multiSelect) => (
            <DataTableToolbar
              filterSlot={
                <LogFilterBar
                  key={JSON.stringify(appliedFilters)}
                  applied={appliedFilters}
                  onApply={handleApplyFilters}
                  onReset={() => handleApplyFilters(createLogFilters())}
                  {...filterOptions}
                  serverOptions={serverOptions}
                  showSourceFilter
                  showIpFilter={!desktopMode}
                  t={t}
                />
              }
              onRefresh={handleRefresh}
            >
              <span className="hidden text-xs tabular-nums text-muted-foreground xl:inline">
                {t("lastUpdated", { time: logsQuery.dataUpdatedAt ? formatLogTime(new Date(logsQuery.dataUpdatedAt).toISOString(), locale, timeZone) : "—" })}
              </span>
              {overview ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-sm"
                  className="size-8 text-muted-foreground"
                  aria-label={t(overviewOpen ? "hideOverview" : "showOverview")}
                  title={t(overviewOpen ? "hideOverview" : "showOverview")}
                  onClick={() => setOverviewOpen((open) => !open)}
                >
                  {overviewOpen ? <PanelTopClose className="size-4" /> : <PanelTopOpen className="size-4" />}
                </Button>
              ) : null}
              {multiSelect}
              <LogColumns table={table} t={t} />
              <Button variant="outline" size="sm" disabled={!logs.length || logsQuery.isPending} onClick={() => downloadJson(logs, "logs")} className="h-8">
                <Download />
                {t("exportCurrentPage")}
              </Button>
            </DataTableToolbar>
          )}
        />
      </div>

      {/* Narrow-window responsive card list */}
      <div className="flex min-h-0 flex-1 flex-col gap-3 md:hidden">
        <LogFilterBar
          key={JSON.stringify(appliedFilters)}
          applied={appliedFilters}
          onApply={handleApplyFilters}
          onReset={() => handleApplyFilters(createLogFilters())}
          {...filterOptions}
          serverOptions={serverOptions}
          showSourceFilter
          showIpFilter={!desktopMode}
          t={t}
        />
        <ListScroll className="min-h-40 flex-1" contentClassName="space-y-2 pb-1">
          {logs.length === 0 ? (
            <div className="rounded-lg border border-divider/80 px-4 py-10 text-center text-sm text-muted-foreground">
              {t(desktopMode ? "emptyMessage" : "auditEmpty")}
            </div>
          ) : (
            logs.map((log) => {
              const Icon = logTypeIcon(log.type)
              const mapped = actionLabel(t, log.action)
              const title = mapped === log.action ? log.action.replaceAll("_", " ") || t("actionOther") : mapped
              const subtitle = resourceLabel(log.resource)
              return (
                <button
                  key={log.id}
                  type="button"
                  onClick={() => openLogDetail(log)}
                  className={cn(
                    "w-full min-w-0 rounded-lg border border-divider/80 bg-card px-3 py-2.5 text-left transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-ring",
                    selectedSummary?.id === log.id && "bg-surface-selected",
                  )}
                >
                  <div className="flex items-start gap-2">
                    <Icon aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
                    <InlineStatusBadge status={log.status} label={statusLabel(t, log.status)} />
                  </div>
                  {subtitle && subtitle !== title ? (
                    <p className="mt-1 truncate pl-6 text-xs text-muted-foreground" title={subtitle}>
                      {subtitle}
                    </p>
                  ) : null}
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 pl-6 text-[11px] text-muted-foreground">
                    <LogTimestamp value={log.created_at} inline />
                    {log.server_name ? <span>· {log.server_name}</span> : null}
                    {log.source ? <span>· {formatLogSource(t, log.source)}</span> : null}
                    {log.duration ? <span className="font-mono tabular-nums">· {formatLogDuration(log.duration)}</span> : null}
                  </div>
                </button>
              )
            })
          )}
        </ListScroll>
        <TablePagination
          page={page}
          totalPages={totalPages}
          totalItems={totalRows}
          pageSize={pageSize}
          onPageChange={handlePageChange}
          onPageSizeChange={handlePageSizeChange}
        />
      </div>

      <Dialog open={isDetailDialogOpen} onOpenChange={(open) => {
        setIsDetailDialogOpen(open)
        if (!open) {
          setSelectedLogId(null)
        }
      }}>
        <DialogContent dismissOnEscape className="flex max-h-[90dvh] min-w-0 flex-col sm:max-w-3xl">
          <DialogHeader className="shrink-0 pr-8">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0 flex-1">
                <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">{selectedLog?.action ? actionLabel(t, selectedLog.action) : detailTitle(t, selectedLog?.type)}</DialogTitle>
                <DialogDescription asChild>
                  <div className="mt-1 flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                    {selectedLog ? <>
                      <InlineStatusBadge label={statusLabel(t, selectedLog.status)} status={selectedLog.status} />
                      <span className="font-mono text-xs [overflow-wrap:anywhere]">ID: {selectedLog.id}</span>
                    </> : <span>{t(desktopMode ? "emptyMessage" : "auditEmpty")}</span>}
                  </div>
                </DialogDescription>
              </div>
              {logs.length > 1 && selectedIndex >= 0 ? (
                <div className="flex shrink-0 items-center gap-0.5">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    disabled={selectedIndex <= 0}
                    title={t("previousRecord")}
                    aria-label={t("previousRecord")}
                    onClick={() => {
                      if (selectedIndex > 0) setSelectedLogId(logs[selectedIndex - 1].id)
                    }}
                  >
                    <ChevronUp className="size-4" />
                  </Button>
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon-sm"
                    className="size-7"
                    disabled={selectedIndex >= logs.length - 1}
                    title={t("nextRecord")}
                    aria-label={t("nextRecord")}
                    onClick={() => {
                      if (selectedIndex < logs.length - 1) setSelectedLogId(logs[selectedIndex + 1].id)
                    }}
                  >
                    <ChevronDown className="size-4" />
                  </Button>
                </div>
              ) : null}
            </div>
          </DialogHeader>
          {detailQuery.error && (
            <LogLoadError message={getErrorMessage(detailQuery.error, t("detailLoadFailed"))}
              retry={() => void detailQuery.refetch()} pending={detailQuery.isFetching} />
          )}
          {selectedLog ? (
            <ListScroll outside className="flex-1" contentClassName="space-y-4 px-1 py-2">
              <ActivityLinks sourceTable={selectedLog.source_table} sourceId={selectedLog.source_id} resources={selectedLog.resources} />
              <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <LogDetailItem label={t("columnTime")} value={<LogTimestamp value={selectedLog.created_at} inline />} />
                <LogDetailItem label={t("columnType")} value={typeLabel(t, selectedLog.type)} />
                {selectedLog.resource && <LogDetailItem label={t("columnResource")} value={selectedLog.resource} />}
                {selectedLog.source && <LogDetailItem label={t("columnSource")} value={formatLogSource(t, selectedLog.source)} />}
                <LogDetailItem label={t("columnDuration")} value={formatLogDuration(selectedLog.duration)} />
                <LogDetailItem label={t("columnServer")} value={selectedLog.server_name || selectedLog.server_id || "-"} />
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
            </ListScroll>
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">{t(desktopMode ? "emptyMessage" : "auditEmpty")}</div>
          )}
        </DialogContent>
      </Dialog>
    </DashboardPageContent>
  )
}
