import { useCopySelection } from "@/components/ui/table-selection"
import { downloadJson } from "@/lib/download-json"
import { ListScroll } from "@/components/ui/scroll-area"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import { actionLabel } from "@/components/logs/action-label"
import { cn } from "@/lib/utils"
import { resourceLabel } from "@/lib/resource-label"
import { ActivityLinks } from "@/components/activity/activity-links"
import { ActivityOverview } from "@/components/activity/activity-overview"
import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import type { ColumnDef } from "@tanstack/react-table"
import {
  Download,
  FileText,
  History,
  Rocket,
  Upload,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { Navigate, useSearchParams } from "react-router-dom"
import { LogPageHeader } from "@/components/logs/log-page-header"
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
  formatLogBytes,
  formatLogDuration,
  formatLogTime,
  useLogClock,
  nextLogSort,
  type LogSortState,
} from "@/components/logs/log-table-parts"
import { operationRecordsQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { groupTargetResults, operationRecordDetailPreview } from "@/pages/dashboard/operation-record-utils"
import { PageLoading } from "@/components/page-loading"

function createDefaultFilters(type?: OperationRecordType): LogFilterValues {
  return createLogFilters(type ? [type] : [])
}

function isOperationRecordType(value: string | null): value is OperationRecordType {
  return value === "connection" || value === "transfer" || value === "execution"
}

function sourceLabel(source: string, t: (key: string) => string) {
  switch (source?.toLowerCase()) {
    case "scheduled":
    case "schedule": return t("scheduledSource")
    case "manual": return t("manualSource")
    case "mcp": return "MCP"
    case "api": return "API"
    case "ssh": return "SSH"
    default: return source || "—"
  }
}

function typeIcon(type: OperationRecordType) {
  if (type === "connection") return History
  if (type === "transfer") return Upload
  if (type === "audit") return FileText
  return Rocket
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
  const [params] = useSearchParams()
  if (params.get("tab") === "activity") {
    const next = new URLSearchParams(params)
    next.delete("tab")
    return <Navigate replace to={{ pathname: "/dashboard/logs", search: next.toString() }} />
  }

  return (
    <>
      <LogPageHeader />
      <OperationLogsContent api={operationRecordsApi} servers={serversApi} overview={server => <ActivityOverview server={server} />} />
    </>
  )
}

type OperationLogRow = OperationRecordSummary & { groupedTargets?: OperationRecordSummary[] }

export function OperationLogsContent({ api, servers, overview }: {
  api: Pick<typeof operationRecordsApi, "list" | "getById">
  servers: Pick<typeof serversApi, "list">
  overview?: (server: { id: string; name: string } | null) => React.ReactNode
}) {
  const { t } = useTranslation("operationLogs")
  const { t: common } = useTranslation("common")
  const copySelection = useCopySelection()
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

  const { options: serverOptions, error: serverError, retry: retryServers } = useLogServerOptions(servers, ready)
  const filteredServer = React.useMemo(() => {
    const id = appliedFilters.server_id
    if (!id) return null
    return { id, name: serverOptions.find((option) => option.value === id)?.label ?? id }
  }, [appliedFilters.server_id, serverOptions])

  const queryParams = React.useMemo<OperationRecordListParams>(() => ({
    page,
    page_size: pageSize,
    ...filtersToParams(appliedFilters),
    category: "activity",
    ...sort,
  }), [appliedFilters, page, pageSize, sort])
  const recordsQuery = useQuery({
    ...operationRecordsQueryOptions(queryParams, api),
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
      return api.getById(selectedId)
    },
    enabled: ready && isDetailDialogOpen && selectedId !== null,
    staleTime: 0,
    refetchInterval: (query) => {
      const status = query.state.data?.status
      return status === "pending" || status === "running" ? 3_000 : false
    },
  })
  const records = React.useMemo(
    () => recordsQuery.data?.records ?? [],
    [recordsQuery.data?.records],
  )
  const { rows, targets } = React.useMemo(() => {
    const grouped = groupTargetResults(records)
    // 聚合信息属于对应行，避免一条日志变化就替换所有列的渲染函数。
    const rows: OperationLogRow[] = grouped.rows.map(record => {
      const groupedTargets = grouped.targets.get(record.id)
      return groupedTargets ? { ...record, groupedTargets } : record
    })
    return { rows, targets: grouped.targets }
  }, [records])
  const totalPages = Math.max(1, recordsQuery.data?.total_pages ?? 1)
  const totalRows = recordsQuery.data?.total ?? 0
  const loading = recordsQuery.isPending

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

  const handleRefresh = () => Promise.all([
    recordsQuery.refetch({ cancelRefetch: false }),
    isDetailDialogOpen && selectedId && detailQuery.refetch({ cancelRefetch: false }),
  ])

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

  const recordColumns = React.useMemo<ColumnDef<OperationLogRow>[]>(() => {
    const meta = (m: DataTableColumnMeta): DataTableColumnMeta => m
    return [
    {
      id: "created_at",
      accessorKey: "created_at",
      size: 132,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnTime")} field="created_at" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => (
        <LogTimestamp value={row.original.created_at} />
      ),
    },
    {
      id: "status",
      accessorKey: "status",
      size: 114,
      minSize: 110,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnStatus")} field="status" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => {
        const retries = Math.max(0, (row.original.attempt ?? 1) - 1)
        return (
          <LogStatusCell
            label={row.original.status === "running" && row.original.progress > 0
              ? statusLabels.running + " " + row.original.progress + "%"
              : statusLabels[row.original.status] ?? statusLabels.unknown}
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
      minSize: 200,
      meta: meta({ align: "left", grow: true }),
      header: () => <LogSortHeader label={t("columnAction")} field="action" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => {
        const record = row.original
        const TypeIcon = typeIcon(record.type)
        const mappedAction = actionLabel(t, record.action)
        const name = resourceLabel(record.title)
        const label = mappedAction !== record.action ? mappedAction : (name !== record.action && name) || record.action.replaceAll("_", " ") || t("actionOther")
        const subtitle = name && name !== "SSH session" && name !== record.action ? name.replace(/^MCP:\s+/, "") : resourceLabel(record.resource)
        const resource = record.source_table === "task_target_runs" ? t("hostResult")
          : subtitle && ![label, record.action, record.server_name].includes(subtitle) ? subtitle : ""
        return (
          <div className="flex w-full min-w-0 items-center gap-2">
            <TypeIcon aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0">
              <div className="truncate font-medium" title={label}>{label}</div>
              {resource && (
                <div className={cn("mt-0.5 truncate text-xs text-muted-foreground dark:text-detail-foreground", record.action === "command" && "font-mono")} title={resource}>{resource}</div>
              )}
            </div>
          </div>
        )
      },
    },
    {
      id: "server_name",
      accessorKey: "server_name",
      size: 146,
      minSize: 130,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnServer")} field="server_name" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => {
        const { resources, server_name } = row.original
        const children = row.original.groupedTargets
        const count = resources?.length || children?.length || 0
        const label = count > 1 ? t("hostCount", { count })
          : resources?.[0]?.name || server_name || children?.[0]?.server_name || "—"
        return <span className="block w-full truncate" title={label}>{label}</span>
      },
    },
    {
      id: "username",
      accessorKey: "username",
      size: 120,
      minSize: 100,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnUser")} field="username" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => <span className="block truncate" title={row.original.username || undefined}>{row.original.username || "—"}</span>,
    },
    {
      id: "duration_ms",
      accessorKey: "duration_ms",
      size: 100,
      minSize: 80,
      meta: meta({ align: "right" }),
      header: () => <LogSortHeader label={t("columnDuration")} field="duration_ms" sort={sort} onSort={handleSort} align="right" />,
      cell: ({ row }) => <span className="whitespace-nowrap tabular-nums">{formatLogDuration(row.original.duration_ms)}</span>,
    },
    {
      id: "type",
      accessorKey: "type",
      size: 100,
      minSize: 80,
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
      size: 104,
      minSize: 80,
      meta: meta({ align: "left" }),
      header: () => <LogSortHeader label={t("columnSource")} field="source" sort={sort} onSort={handleSort} />,
      cell: ({ row }) => <span className="block truncate text-xs text-muted-foreground" title={row.original.source || undefined}>{sourceLabel(row.original.source, t)}</span>,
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
      size: 130,
      minSize: 130,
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
      size: 90,
      minSize: 80,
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
        const result = row.original.error_message || resourceLabel(row.original.resource) || sourceLabel(row.original.source, t)
        return (
          <span className={cn("block w-full truncate text-muted-foreground", result !== "-" && "dark:text-detail-foreground")} title={result === "-" ? undefined : result}>
            {result}
          </span>
        )
      },
    },
  ]}, [categoryLabels, handleSort, sort, statusLabels, t, typeLabels])

  const filterOptions = React.useMemo(() => {
    const typeOptions: ServerFilterOption[] = [
      { label: t("typeConnection"), value: "connection" },
      { label: t("typeTransfer"), value: "transfer" },
      { label: t("typeExecution"), value: "execution" },
    ]
    const statusOptions: ServerFilterOption[] = (
      ["pending", "running", "success", "failure", "partial", "canceled", "timeout", "warning"] as const
    ).map((value) => ({ label: statusLabels[value], value }))
    return { typeOptions, statusOptions }
  }, [statusLabels, t])

  return (
    // 内容画布填满可视高度，剩余高度交给表格行区域；固定部分本身放不下时才由外层页面滚动。
    <DashboardPageContent className="min-h-auto gap-3 sm:gap-4">
      {overview?.(filteredServer)}
      {serverError && (
        <LogLoadError message={t("serverOptionsFailed")} retry={() => void retryServers()} pending={false} />
      )}
      {recordsQuery.error && (
        <LogLoadError message={getErrorMessage(recordsQuery.error, t("loadFailed"))}
          retry={handleRefresh} pending={recordsQuery.isFetching} />
      )}

      <DataTable
        data={rows}
        columns={recordColumns}
        loading={loading && records.length === 0}
        currentPage={page}
        pageCount={totalPages}
        pageSize={pageSize}
        totalRows={totalRows}
        rangeLabel={targets.size ? t("groupedRange", { rows: rows.length, total: totalRows }) : undefined}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
        emptyMessage={t("empty")}
        density="standard"
        selection={{
          tableId: "operation-logs",
          scope: JSON.stringify([appliedFilters, sort]),
          rowId: row => row.id,
          rowLabel: row => `${actionLabel(t, row.action)} · ${row.id}`,
          actions: selected => [
            { label: common("tableExportSelection"), icon: Download, onSelect: () => {
              const source = selected.flatMap(({ groupedTargets, ...record }) => [record, ...(groupedTargets ?? [])])
              downloadJson(source, "operation-records-selected")
            } },
            copySelection(common("tableCopyIds"), selected.map(row => row.id)),
          ],
        }}
        initialColumnVisibility={{ category: false, username: false, type: false, source: true, ip: false, result: false, files: false, progress: false }}
        onRowClick={(record) => {
          setSelectedId(record.id)
          setIsDetailDialogOpen(true)
        }}
        getRowClassName={(record) => (
          selectedRecord?.id === record.id ? "bg-surface-selected hover:bg-surface-selected" : undefined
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
                t={t}
              />
            }
            onRefresh={handleRefresh}
          >
            <span className="text-xs tabular-nums text-muted-foreground">
              {t("lastUpdated", { time: recordsQuery.dataUpdatedAt ? formatLogTime(new Date(recordsQuery.dataUpdatedAt).toISOString(), locale, timeZone) : "—" })}
            </span>
            {multiSelect}
            <LogColumns table={table} t={t} />
            <Button variant="outline" size="sm" disabled={!records.length || recordsQuery.isPending} onClick={() => downloadJson(records, "operation-records")} className="h-8">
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
            <DialogTitle className="line-clamp-2 [overflow-wrap:anywhere]">{selectedRecord ? (selectedRecord.action === "ssh_session" || selectedRecord.action === "command"
              ? actionLabel(t, selectedRecord.action) : resourceLabel(selectedRecord.title) || actionLabel(t, selectedRecord.action)) : t("detailTitle")}</DialogTitle>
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
            <ListScroll outside className="flex-1" contentClassName="space-y-4 px-1 py-2">
              {selectedRecord.source_table === "task_target_runs" && Array.from(targets).map(([id, children]) =>
                children.some(child => child.id === selectedRecord.id)
                  ? <Button key={id} variant="ghost" size="sm" onClick={() => setSelectedId(id)}>← {t("actionRun")}</Button>
                  : null)}
              <ActivityLinks sourceTable={selectedRecord.source_table} sourceId={selectedRecord.source_id} resources={selectedRecord.resources} />
              <div className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2">
                <LogDetailItem label={t("columnTime")} value={<LogTimestamp value={selectedRecord.created_at} inline />} />
                <LogDetailItem label={t("columnType")} value={typeLabels[selectedRecord.type]} />
                <LogDetailItem label={t("columnCategory")} value={categoryLabels[selectedRecord.category]} />
                <LogDetailItem label={t("columnAction")} value={actionLabel(t, selectedRecord.action)} />
                {selectedRecord.username && <LogDetailItem label={t("columnUser")} value={selectedRecord.username} />}
                {selectedRecord.server_name && <LogDetailItem label={t("columnServer")} value={selectedRecord.server_name} />}
                {selectedRecord.source && <LogDetailItem label={t("columnSource")} value={sourceLabel(selectedRecord.source, t)} />}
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
              {selectedRecord.error_message && <p className="text-sm text-negative">{selectedRecord.error_message}</p>}
              {targets.has(selectedRecord.id) && (
                <section className="space-y-1">
                  <h3 className="text-sm font-medium">{t("targetResults")}</h3>
                  {targets.get(selectedRecord.id)?.map(target => (
                    <button key={target.id} type="button" onClick={() => setSelectedId(target.id)}
                      className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left text-sm hover:bg-surface-hover">
                      <span className="min-w-0 flex-1 truncate">{target.server_name || t("hostResult")}</span>
                      <span className="tabular-nums text-xs text-muted-foreground">{formatLogDuration(target.duration_ms)}</span>
                      <InlineStatusBadge status={target.status} label={statusLabels[target.status] ?? statusLabels.unknown} />
                    </button>
                  ))}
                </section>
              )}
              <LogPayload
                key={selectedId ?? "none"}
                rawValue={selectedRecord.detail_json || undefined}
                title={t(`detailPreview${selectedRecord.type.charAt(0).toUpperCase()}${selectedRecord.type.slice(1)}`)}
                value={detailPreviewValue}
                loading={detailQuery.isPending}
                copyLabel={t("copy")}
                copyFailed={t("copyFailed")}
              />
            </ListScroll>
          ) : detailQuery.isPending ? (
            <PageLoading className="min-h-56" />
          ) : (
            <div className="py-10 text-center text-sm text-muted-foreground">{t("empty")}</div>
          )}
        </DialogContent>
      </Dialog>
    </DashboardPageContent>
  )
}
