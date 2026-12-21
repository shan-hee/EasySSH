import { ListScroll } from "@/components/ui/scroll-area"
import React from "react"
import {
  ColumnDef,
  type Column,
  type Row,
  SortingState,
  VisibilityState,
  flexRender,
  getCoreRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
} from "@tanstack/react-table"

import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import { getColumnMeta, resolveColumnClass } from "@/components/ui/column-meta"
import { usePageSelection, useTablePreferences, type TableSelection } from "@/components/ui/table-selection"
import { TablePagination } from "@/components/ui/table-pagination"
import { DEFAULT_TABLE_PAGE_SIZE } from "@/lib/table-pagination"
import { cn } from "@/lib/utils"
import { useTranslation } from "react-i18next"

export {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@/lib/table-pagination"

export type TableDensity = "compact" | "standard" | "comfortable"

interface DataTableProps<TData, TValue = unknown> {
  data: TData[]
  columns: ColumnDef<TData, TValue>[]
  loading?: boolean
  initialColumnVisibility?: VisibilityState
  currentPage?: number
  pageCount?: number
  pageSize?: number
  pageSizeOptions?: readonly number[]
  totalRows?: number
  rangeLabel?: string
  onPageChange?: (page: number) => void
  onPageSizeChange?: (pageSize: number) => void
  emptyMessage?: string
  className?: string
  selection?: TableSelection<TData>
  toolbar?: (table: ReturnType<typeof useReactTable<TData>>, multiSelect: React.ReactNode) => React.ReactNode
  density?: TableDensity
  onRowClick?: (row: TData) => void
  getRowClassName?: (row: TData) => string | undefined
}

export function formatTimestamp(timestamp: string, locale?: string): { date: string; time: string } {
  const date = new Date(timestamp)
  if (!Number.isFinite(date.getTime())) return { date: "—", time: "" }
  return {
    date: date.toLocaleDateString(locale),
    time: date.toLocaleTimeString(locale, {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    }),
  }
}

// 获取密度对应的样式类名
function getDensityClasses(density: TableDensity) {
  switch (density) {
    case "compact":
      return {
        header: "px-2 py-1 h-8 text-xs",
        cell: "h-9 px-2 py-0.5 text-[13px]",
      }
    case "comfortable":
      return {
        header: "px-4 py-2 h-10",
        cell: "h-12 px-4 py-2",
      }
    default: // standard
      return {
        header: "px-3 py-2 h-10",
        cell: "h-11 px-3 py-1.5",
      }
  }
}

// TanStack 在数据数组变化时会重建 Row。按原始记录和可见列判断，
// 刷新状态、悬浮栏和复选框的变更无需重绘业务单元格。
function RowCells<T>({ row, cellClass }: {
  row: Row<T>
  columns: Column<T>[]
  cellClass: string
}) {
  return row.getVisibleCells().map(cell => (
    <TableCell key={cell.id} className={cn(cellClass, resolveColumnClass(cell.column.columnDef, "cell"))}>
      {flexRender(cell.column.columnDef.cell, cell.getContext())}
    </TableCell>
  ))
}

const StableRowCells = React.memo(RowCells, (previous, next) =>
  previous.row.original === next.row.original &&
  previous.row.id === next.row.id &&
  previous.columns === next.columns &&
  previous.cellClass === next.cellClass
) as unknown as typeof RowCells

export function DataTable<TData, TValue = unknown>(props: DataTableProps<TData, TValue>) {
  return <DataTableView key={props.selection?.tableId} {...props} />
}

function DataTableView<TData, TValue>({
  data,
  columns,
  loading = false,
  initialColumnVisibility,
  currentPage: currentPageProp,
  pageCount,
  pageSize: pageSizeProp,
  pageSizeOptions,
  totalRows,
  rangeLabel,
  onPageChange,
  onPageSizeChange,
  emptyMessage,
  className,
  selection,
  toolbar,
  density = "standard",
  onRowClick,
  getRowClassName,
}: DataTableProps<TData, TValue>) {
  const { t: tCommon } = useTranslation("common")
  const [sorting, setSorting] = React.useState<SortingState>([])
  const preferences = useTablePreferences(selection?.tableId, initialColumnVisibility)
  const [internalCurrentPage, setInternalCurrentPage] = React.useState(1)
  const [internalPageSize, setInternalPageSize] = React.useState(
    pageSizeProp ?? DEFAULT_TABLE_PAGE_SIZE
  )
  const scrollContainerRef = React.useRef<HTMLDivElement>(null)

  const pageSize = pageSizeProp ?? internalPageSize
  const totalItems = totalRows ?? data.length
  const totalPages = pageCount ?? Math.ceil(totalItems / pageSize)
  const currentPage = currentPageProp ?? Math.min(internalCurrentPage, Math.max(1, totalPages))
  const densityClasses = getDensityClasses(density)

  // TanStack Table 的 hook 按设计会返回带有命令式能力的对象，这里保留其官方用法。
  // eslint-disable-next-line react-hooks/incompatible-library
  const table = useReactTable({
    data,
    columns,
    getCoreRowModel: getCoreRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    getSortedRowModel: getSortedRowModel(),
    onSortingChange: setSorting,
    onColumnVisibilityChange: preferences.setColumns,
    initialState: { columnVisibility: initialColumnVisibility },
    getRowId: selection?.rowId,
    enableRowSelection: false,
    state: {
      sorting,
      columnVisibility: preferences.columns,
      pagination: {
        pageIndex: currentPage - 1,
        pageSize,
      },
    },
    manualPagination: pageCount !== undefined,
    pageCount: pageCount,
  })

  const pageRows = table.getRowModel().rows
  const multi = usePageSelection(
    loading ? [] : pageRows.map(row => row.original), selection,
    JSON.stringify([currentPage, pageSize, sorting]), preferences,
  )

  // Background refreshes preserve the current reading position.
  React.useEffect(() => {
    if (scrollContainerRef.current) scrollContainerRef.current.scrollTop = 0
  }, [currentPage, pageSize])

  const handlePageChange = (page: number) => {
    if (totalPages < 1) {
      return
    }

    const nextPage = Math.min(Math.max(page, 1), totalPages)
    setInternalCurrentPage(nextPage)

    if (nextPage !== currentPage) {
      onPageChange?.(nextPage)
    }
  }

  const handlePageSizeChange = (newPageSize: number) => {
    setInternalPageSize(newPageSize)
    setInternalCurrentPage(1) // 重置到第一页
    onPageSizeChange?.(newPageSize)
  }
  const effectiveEmptyMessage = emptyMessage ?? tCommon("tableEmpty")
  const visibleColumns = table.getVisibleLeafColumns()
  // An un-sized column takes spare space, but keeps its requested minimum
  // when narrower windows scroll horizontally.
  const tableMinWidth = visibleColumns.reduce(
    (sum, { columnDef }) => sum + ((getColumnMeta(columnDef).grow ? columnDef.minSize : columnDef.size) ?? 0),
    multi.enabled ? 44 : 0,
  )

  return (
    // 作为纵向 flex 子项占满父容器剩余高度。只有行区域是弹性的：工具栏与分页始终完整显示，
    // 表格主体保留最小可读高度，行区域内滚动。
    <div onKeyDown={multi.onKeyDown} className={cn("@container/data-table flex min-h-auto flex-1 flex-col gap-3", className)}>
      <div className="flex min-h-56 min-w-0 flex-1 flex-col">
        {toolbar?.(table, multi.trigger)}

        {/* 可滚动内容区域（单表 + 吸顶表头，避免对不齐） */}
        <ListScroll
          ref={scrollContainerRef}
          overlay={multi.bar}
          horizontal
          outside
          aria-busy={loading}
          className="min-h-36 flex-1 [contain:size]"
        >
          <Table
            fixedLayout
            style={{ minWidth: tableMinWidth || undefined }}
            className={cn(loading && "invisible")}
          >
            <colgroup>
              {multi.enabled && <col style={{ width: 44 }} />}
              {visibleColumns.map(({ id, columnDef }) => (
                <col key={id} style={{ width: getColumnMeta(columnDef).grow ? undefined : columnDef.size }} />
              ))}
            </colgroup>
            <TableHeader>
              {table.getHeaderGroups().map((headerGroup) => (
                <TableRow
                  key={headerGroup.id}
                  className="border-0 bg-table-header hover:bg-table-header"
                >
                  {multi.enabled && <TableHead data-selection-column scope="col" className={cn(densityClasses.header, "sticky top-0 z-[2] bg-table-header px-0 text-center shadow-[inset_0_-1px_var(--border)]")}>{multi.head}</TableHead>}
                  {headerGroup.headers.map((header) => (
                    <TableHead
                      key={header.id}
                      scope="col"
                      aria-sort={header.column.getIsSorted() === "asc" ? "ascending" : header.column.getIsSorted() === "desc" ? "descending" : undefined}
                      className={cn(
                        "sticky top-0 z-[2] whitespace-nowrap bg-table-header shadow-[inset_0_-1px_var(--border)]",
                        densityClasses.header,
                        resolveColumnClass(header.column.columnDef, "head")
                      )}
                    >
                      {header.isPlaceholder
                        ? null
                        : flexRender(
                            header.column.columnDef.header,
                            header.getContext()
                          )}
                    </TableHead>
                  ))}
                </TableRow>
              ))}
            </TableHeader>
            <TableBody>
              {pageRows.length ? (
                pageRows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={multi.isSelected(row.id) && "selected"}
                    aria-selected={multi.enabled ? multi.isSelected(row.id) : undefined}
                    tabIndex={onRowClick || multi.enabled ? 0 : undefined}
                    onKeyDown={(event) => {
                      if (event.currentTarget !== event.target || event.nativeEvent.isComposing) return
                      if (event.key === " " && multi.enabled) {
                        event.preventDefault()
                        multi.toggle(row.id)
                        return
                      }
                      if (!onRowClick) return
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        onRowClick(row.original)
                      }
                    }}
                    onClick={(event) => {
                      if (!onRowClick || (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [data-selection-cell], [role=checkbox], [role=menuitem]"))) return
                      event.currentTarget.focus({ preventScroll: true })
                      onRowClick(row.original)
                    }}
                    className={cn(
                      "bg-table",
                      onRowClick && "cursor-pointer",
                      (onRowClick || multi.enabled) && "focus-visible:bg-table-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                      getRowClassName?.(row.original)
                    )}
                  >
                    {multi.enabled && <TableCell data-selection-column data-selection-cell className={cn(densityClasses.cell, "cursor-default px-0 text-center")}>{multi.checkbox(row.original)}</TableCell>}
                    <StableRowCells row={row} columns={visibleColumns} cellClass={densityClasses.cell} />
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={visibleColumns.length + Number(multi.enabled)}
                    className={cn("h-24 text-center", densityClasses.cell)}
                  >
                    {effectiveEmptyMessage}
                  </TableCell>
                </TableRow>
              )}
            </TableBody>
          </Table>
          {loading && (
            <div role="status" aria-label={tCommon("loading")} className="absolute inset-0 space-y-3 overflow-hidden bg-background p-4">
              {Array.from({ length: Math.min(pageSize, 10) }).map((_, i) => (
                <div
                  key={i}
                  className="flex items-center gap-3"
                >
                  <div className="h-8 bg-muted rounded-md flex-1 animate-pulse" />
                  <div className="h-8 bg-muted rounded-md w-1/4 animate-pulse" />
                  <div className="h-8 bg-muted rounded-md w-1/6 animate-pulse" />
                </div>
              ))}
            </div>
          )}
        </ListScroll>
      </div>

      <TablePagination
        page={currentPage}
        totalPages={totalPages}
        totalItems={totalItems}
        rangeLabel={rangeLabel}
        pageSize={pageSize}
        pageSizeOptions={pageSizeOptions}
        onPageChange={handlePageChange}
        onPageSizeChange={handlePageSizeChange}
      />
    </div>
  )
}
