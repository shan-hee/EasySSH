import React from "react"
import {
  ColumnDef,
  SortingState,
  VisibilityState,
  RowSelectionState,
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
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  DEFAULT_TABLE_PAGE_SIZE,
  TABLE_PAGE_SIZE_OPTIONS,
} from "@/lib/table-pagination"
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
  enableRowSelection?: boolean
  toolbar?: (table: ReturnType<typeof useReactTable<TData>>) => React.ReactNode
  compactPage?: boolean
  density?: TableDensity
  onRowClick?: (row: TData) => void
  getRowClassName?: (row: TData) => string | undefined
  getRowId?: (row: TData, index: number) => string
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

export function DataTable<TData, TValue = unknown>({
  data,
  columns,
  loading = false,
  initialColumnVisibility,
  currentPage: currentPageProp,
  pageCount,
  pageSize: pageSizeProp,
  pageSizeOptions = TABLE_PAGE_SIZE_OPTIONS,
  totalRows,
  rangeLabel,
  onPageChange,
  onPageSizeChange,
  emptyMessage,
  className,
  enableRowSelection = false,
  toolbar,
  compactPage = false,
  density = "standard",
  onRowClick,
  getRowClassName,
  getRowId,
}: DataTableProps<TData, TValue>) {
  const { t: tCommon } = useTranslation("common")
  const [sorting, setSorting] = React.useState<SortingState>([])
  const [columnVisibility, setColumnVisibility] = React.useState<VisibilityState>(initialColumnVisibility ?? {})
  const [rowSelection, setRowSelection] = React.useState<RowSelectionState>({})
  const [internalCurrentPage, setInternalCurrentPage] = React.useState(1)
  const [internalPageSize, setInternalPageSize] = React.useState(
    pageSizeProp ?? DEFAULT_TABLE_PAGE_SIZE
  )
  const [inputPage, setInputPage] = React.useState("")
  const scrollContainerRef = React.useRef<HTMLDivElement>(null)

  const pageSize = pageSizeProp ?? internalPageSize
  const totalItems = totalRows ?? data.length
  const totalPages = pageCount ?? Math.ceil(totalItems / pageSize)
  const currentPage = currentPageProp ?? Math.min(internalCurrentPage, Math.max(1, totalPages))
  const firstVisible = Math.max(1, Math.min(currentPage - 2, totalPages - 4))
  const pageWindow = Array.from({ length: Math.min(5, totalPages) }, (_, index) => firstVisible + index)
  const lastVisible = pageWindow.at(-1) ?? 0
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
    onColumnVisibilityChange: setColumnVisibility,
    onRowSelectionChange: setRowSelection,
    getRowId,
    enableRowSelection: enableRowSelection,
    state: {
      sorting,
      columnVisibility,
      rowSelection,
      pagination: {
        pageIndex: currentPage - 1,
        pageSize,
      },
    },
    manualPagination: pageCount !== undefined,
    pageCount: pageCount,
  })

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
    setInputPage("")

    if (nextPage !== currentPage) {
      onPageChange?.(nextPage)
    }
  }

  const handleJumpToPage = () => {
    const page = Number(inputPage)
    if (Number.isInteger(page) && page >= 1 && page <= totalPages) {
      handlePageChange(page)
    } else {
      setInputPage("")
    }
  }

  const handlePageSizeChange = (newPageSize: number) => {
    setInternalPageSize(newPageSize)
    setInternalCurrentPage(1) // 重置到第一页
    setInputPage("")
    onPageSizeChange?.(newPageSize)
  }
  const shortPage = compactPage && !loading && table.getRowModel().rows.length <= 8
  const effectiveEmptyMessage = emptyMessage ?? tCommon("tableEmpty")
  const visibleColumns = table.getVisibleLeafColumns()
  // An un-sized column takes spare space, but keeps its requested minimum
  // when narrower windows scroll horizontally.
  const tableMinWidth = visibleColumns.reduce(
    (sum, { columnDef }) => sum + ((getColumnMeta(columnDef).grow ? columnDef.minSize : columnDef.size) ?? 0),
    0,
  )

  return (
    // 作为纵向 flex 子项占满父容器剩余高度。只有行区域是弹性的：工具栏与分页始终完整显示，
    // 表格主体保留最小可读高度，行区域内滚动。
    <div className={cn("@container/data-table flex min-h-auto flex-1 flex-col gap-4", className)}>
      <div className={cn("flex flex-col overflow-hidden", shortPage ? "min-h-36 shrink" : "min-h-80 flex-1")}>
        {toolbar && toolbar(table)}

        {/* 可滚动内容区域（单表 + 吸顶表头，避免对不齐） */}
        <div
          ref={scrollContainerRef}
          aria-busy={loading}
          // basis-0 是确定的 0px（flex-1 是 0%，在自适应高度下会按整表内容计算），
          // 外层容器据此只把工具栏和分页计入内容高度，行再多也不会把页面撑高。
          className={cn(
            "relative min-h-36 bg-table scrollbar-custom [scrollbar-gutter:stable]",
            shortPage ? "shrink" : "grow basis-0",
            loading ? "overflow-hidden" : "overflow-auto",
          )}
        >
          <Table
            fixedLayout
            style={{ minWidth: tableMinWidth || undefined }}
            className={cn(loading && "invisible")}
          >
            <colgroup>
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
              {table.getRowModel().rows?.length ? (
                table.getRowModel().rows.map((row) => (
                  <TableRow
                    key={row.id}
                    data-state={row.getIsSelected() && "selected"}
                    aria-selected={enableRowSelection ? row.getIsSelected() : undefined}
                    tabIndex={onRowClick ? 0 : undefined}
                    onKeyDown={(event) => {
                      if (!onRowClick || event.currentTarget !== event.target || event.nativeEvent.isComposing) return
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault()
                        onRowClick(row.original)
                      }
                    }}
                    onClick={(event) => {
                      if (!onRowClick || (event.target instanceof Element && event.target.closest("button, a, input, select, textarea, [role=checkbox], [role=menuitem]"))) return
                      event.currentTarget.focus({ preventScroll: true })
                      onRowClick(row.original)
                    }}
                    className={cn(
                      "bg-table",
                      onRowClick && "cursor-pointer focus-visible:bg-table-row-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                      getRowClassName?.(row.original)
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <TableCell
                        key={cell.id}
                        className={cn(
                          densityClasses.cell,
                          resolveColumnClass(cell.column.columnDef, "cell")
                        )}
                      >
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext()
                        )}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : (
                <TableRow>
                  <TableCell
                    colSpan={table.getVisibleLeafColumns().length}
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
        </div>
      </div>

      {/* 分页控件：按表格自身宽度折叠页码与跳转，而不是按视口 */}
      <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
        <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground">
          <div>
            {rangeLabel ?? tCommon("tableRange", {
              from: Math.min((currentPage - 1) * pageSize + 1, totalItems),
              to: Math.min(currentPage * pageSize, totalItems),
              total: totalItems,
            })}
          </div>
          {enableRowSelection && table.getSelectedRowModel().rows.length > 0 && (
            <div className="flex items-center gap-1">
              <span>
                {tCommon("tableSelectedRows", {
                  count: table.getSelectedRowModel().rows.length,
                })}
              </span>
            </div>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center justify-end gap-3">
          {/* 每页显示数量 */}
          <div className="flex items-center gap-2">
            <span className="text-sm text-muted-foreground whitespace-nowrap">
              {tCommon("tablePerPage")}
            </span>
            <Select value={pageSize.toString()} onValueChange={(value) => handlePageSizeChange(Number(value))}>
              <SelectTrigger aria-label={tCommon("tablePerPage")} className="w-20 h-8">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {pageSizeOptions.map((option) => (
                  <SelectItem key={option} value={option.toString()}>
                    {option}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <span className="text-sm text-muted-foreground whitespace-nowrap">
              {tCommon("tableItems")}
            </span>
          </div>

          {/* 分页导航 */}
          <div className="flex items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => handlePageChange(currentPage - 1)}
              disabled={currentPage === 1}
            >
              {tCommon("tablePrevPage")}
            </Button>

            {totalPages > 1 && (
              <>
                <span className="text-xs text-muted-foreground @lg/data-table:hidden">{currentPage} / {totalPages}</span>
                <div className="hidden items-center gap-0.5 @lg/data-table:flex">
                  {firstVisible > 1 && (
                    <Button variant="ghost" size="sm" onClick={() => handlePageChange(1)} aria-label={tCommon("selectPage", { page: 1 })}>1</Button>
                  )}
                  {firstVisible > 2 && <span aria-hidden="true" className="text-muted-foreground">…</span>}
                  {pageWindow.map(page => (
                    <Button
                      key={page}
                      size="sm"
                      variant={page === currentPage ? "secondary" : "ghost"}
                      aria-current={page === currentPage ? "page" : undefined}
                      aria-label={tCommon("selectPage", { page })}
                      className="min-w-8 px-2"
                      onClick={() => handlePageChange(page)}
                    >
                      {page}
                    </Button>
                  ))}
                  {lastVisible + 1 < totalPages && <span aria-hidden="true" className="text-muted-foreground">…</span>}
                  {lastVisible < totalPages && (
                    <Button variant="ghost" size="sm" onClick={() => handlePageChange(totalPages)} aria-label={tCommon("selectPage", { page: totalPages })}>{totalPages}</Button>
                  )}
                </div>
              </>
            )}

            <Button
              variant="ghost"
              size="sm"
              onClick={() => handlePageChange(currentPage + 1)}
              disabled={currentPage === totalPages || totalPages === 0}
            >
              {tCommon("tableNextPage")}
            </Button>
          </div>

          {/* 页面跳转 */}
          {totalPages > 1 && (
            <div className="hidden items-center gap-2 @3xl/data-table:flex">
              <span className="text-sm text-muted-foreground">
                {tCommon("tableJumpTo")}
              </span>
              <Input
                aria-label={tCommon("tableJumpTo")}
                type="number"
                min={1}
                max={totalPages}
                value={inputPage}
                onChange={(e) => setInputPage(e.target.value)}
                placeholder={currentPage.toString()}
                className="w-16 h-8 text-center"
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                    handleJumpToPage()
                  }
                }}
              />
              <span className="text-sm text-muted-foreground">
                {tCommon("tablePage")}
              </span>
              <Button size="sm" onClick={handleJumpToPage} className="h-8">
                {tCommon("tableJumpButton")}
              </Button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
