import { RollingNumber } from "@/components/motion/rolling-number"
import { useState } from "react"
import { ChevronLeft, ChevronRight, CornerDownLeft, Ellipsis } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { TABLE_PAGE_SIZE_OPTIONS } from "@/lib/table-pagination"
import { cn } from "@/lib/utils"

interface TablePaginationProps {
  page: number
  totalPages: number
  totalItems: number
  rangeLabel?: string
  pageSize: number
  pageSizeOptions?: readonly number[]
  onPageChange: (page: number) => void
  onPageSizeChange: (size: number) => void
  className?: string
}

// 最多七个位置，翻页时两端箭头保持原位。
function pageNumbers(page: number, total: number) {
  if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1)
  if (page <= 4) return [1, 2, 3, 4, 5, "end", total]
  if (page >= total - 3) return [1, "start", total - 4, total - 3, total - 2, total - 1, total]
  return [1, "start", page - 1, page, page + 1, "end", total]
}

function PageJump({ page, totalPages, onPageChange, compact }: Pick<TablePaginationProps, "page" | "totalPages" | "onPageChange"> & {
  compact?: boolean
}) {
  const { t } = useTranslation("common")
  const [open, setOpen] = useState(false)
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size={compact ? "sm" : "icon-sm"}
          className={compact ? "px-1.5 text-xs @2xl/pager:hidden" : undefined}
          title={t("tableJumpTo")} aria-label={compact ? `${page} / ${totalPages} · ${t("tableJumpTo")}` : t("tableJumpTo")}>
          {compact ? `${page} / ${totalPages}` : <Ellipsis />}
        </Button>
      </PopoverTrigger>
      <PopoverContent side="top" align="end" aria-label={t("tableJumpTo")} className="w-auto p-1.5">
        <form className="flex items-center gap-1" onSubmit={event => {
          event.preventDefault()
          event.stopPropagation()
          const next = Number(new FormData(event.currentTarget).get("page"))
          if (!Number.isInteger(next) || next < 1 || next > totalPages) return
          setOpen(false)
          if (next !== page) onPageChange(next)
        }}>
          <Input name="page" type="number" inputMode="numeric" required min={1} max={totalPages}
            aria-label={t("tableJumpTo")} placeholder={`1–${totalPages}`} className="h-8 w-24 px-2 tabular-nums" />
          <Button type="submit" variant="ghost" size="icon-sm" title={t("tableJumpTo")} aria-label={t("tableJumpTo")}>
            <CornerDownLeft />
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

export function TablePagination({
  page, totalPages, totalItems, pageSize, pageSizeOptions = TABLE_PAGE_SIZE_OPTIONS,
  rangeLabel, onPageChange, onPageSizeChange, className,
}: TablePaginationProps) {
  const { t } = useTranslation("common")
  const total = <RollingNumber value={t("tableTotal", { total: totalItems })} />
  const multiple = totalPages > 1
  return (
    <nav aria-label={t("tablePagination")} className={cn(
      "@container/pager flex shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 text-xs tabular-nums text-muted-foreground",
      className,
    )}>
      <span aria-live="polite">
        {rangeLabel ?? (!multiple ? total : (
          <>
            <span className="@2xl/pager:hidden">{total}</span>
            <span className="hidden @2xl/pager:inline">{t("tableRange", {
              from: (page - 1) * pageSize + 1,
              to: Math.min(page * pageSize, totalItems),
              total: totalItems,
            })}</span>
          </>
        ))}
      </span>
      <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
        <Select value={String(pageSize)} onValueChange={value => onPageSizeChange(Number(value))}>
          <SelectTrigger size="sm" aria-label={t("tablePerPage")}
            className="gap-1 border-transparent bg-transparent px-2 text-xs hover:bg-surface-hover dark:bg-transparent dark:enabled:hover:bg-surface-hover">
            <SelectValue />
          </SelectTrigger>
          <SelectContent align="end" className="min-w-0">
            {pageSizeOptions.map(size => (
              <SelectItem key={size} value={String(size)} className="text-xs">{t("tablePageSize", { size })}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div className="flex items-center gap-0.5">
          <Button type="button" variant="ghost" size="icon-sm" disabled={!multiple || page <= 1}
            onClick={() => onPageChange(page - 1)} title={t("tablePrevPage")} aria-label={t("tablePrevPage")}>
            <ChevronLeft />
          </Button>
          {multiple && (
            <>
              <PageJump compact page={page} totalPages={totalPages} onPageChange={onPageChange} />
              <div className="hidden items-center gap-0.5 @2xl/pager:flex">
                {pageNumbers(page, totalPages).map(item => typeof item === "number" ? (
                  <Button key={item} type="button" size="icon-sm" variant="ghost"
                    className="w-auto min-w-8 px-1 text-xs aria-[current=page]:bg-surface-selected aria-[current=page]:text-foreground"
                    aria-current={item === page ? "page" : undefined} aria-label={t("selectPage", { page: item })}
                    onClick={() => { if (item !== page) onPageChange(item) }}>
                    {item}
                  </Button>
                ) : (
                  <PageJump key={item} page={page} totalPages={totalPages} onPageChange={onPageChange} />
                ))}
              </div>
            </>
          )}
          <Button type="button" variant="ghost" size="icon-sm" disabled={!multiple || page >= totalPages}
            onClick={() => onPageChange(page + 1)} title={t("tableNextPage")} aria-label={t("tableNextPage")}>
            <ChevronRight />
          </Button>
        </div>
      </div>
    </nav>
  )
}
