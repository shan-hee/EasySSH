import { ListScroll } from "@/components/ui/scroll-area"
import * as React from "react"
import { useQuery } from "@tanstack/react-query"
import { CalendarIcon, Search, SlidersHorizontal, X } from "lucide-react"
import type { DateRange } from "react-day-picker"

import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Calendar } from "@/components/ui/calendar"
import { DataTableFacetedFilter } from "@/components/ui/data-table-faceted-filter"
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover"
import { Input, SearchInput } from "@/components/ui/input"
import type { serversApi } from "@/lib/api/servers"
import { queryKeys } from "@/lib/query-keys"
import { getServerDisplayName, loadAllServers } from "@/lib/server-utils"

export interface ServerFilterOption {
  label: string
  value: string
}

export interface LogFilterValues {
  type: string[]
  category: string[]
  status: string[]
  server_id: string
  source: string
  ip: string
  keyword: string
  start_date: string
  end_date: string
}

export function createLogFilters(type: string[] = []): LogFilterValues {
  return {
    type,
    category: [],
    status: [],
    server_id: "",
    source: "",
    ip: "",
    keyword: "",
    start_date: "",
    end_date: "",
  }
}

export type LogServersApi = Pick<typeof serversApi, "list">

/** 服务器筛选的选项；Web 与桌面端各自传入服务器列表接口。 */
export function useLogServerOptions(api: LogServersApi, enabled: boolean) {
  const query = useQuery({
    queryKey: queryKeys.logs.servers,
    queryFn: () => loadAllServers((params) => api.list(params)),
    enabled,
    staleTime: 60_000,
  })
  const options = React.useMemo<ServerFilterOption[]>(
    () => (query.data ?? []).map((server) => ({ label: getServerDisplayName(server), value: server.id })),
    [query.data],
  )
  return { options, error: query.isError, retry: query.refetch }
}

function parseDateValue(value: string) {
  if (!value) return null
  const [year, month, day] = value.split("-").map(Number)
  if (!year || !month || !day) return null
  const date = new Date(year, month - 1, day)
  return Number.isNaN(date.getTime()) ? null : date
}

function formatDateValue(date: Date) {
  const year = date.getFullYear()
  const month = String(date.getMonth() + 1).padStart(2, "0")
  const day = String(date.getDate()).padStart(2, "0")
  return `${year}-${month}-${day}`
}

export function LogDateRangeFilterButton({
  title,
  startValue,
  endValue,
  onRangeChange,
  clearLabel,
  todayLabel,
}: {
  title: string
  startValue: string
  endValue: string
  onRangeChange: (range: { start: string; end: string }) => void
  clearLabel: string
  todayLabel: string
}) {
  const startDate = React.useMemo(() => parseDateValue(startValue), [startValue])
  const endDate = React.useMemo(() => parseDateValue(endValue), [endValue])
  const anchorDate = React.useMemo(() => startDate || endDate || new Date(), [endDate, startDate])
  const [open, setOpen] = React.useState(false)
  const [month, setMonth] = React.useState(() => new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1))
  const selectedRange = React.useMemo<DateRange | undefined>(() => (
    startDate || endDate
      ? { from: startDate ?? undefined, to: endDate ?? undefined }
      : undefined
  ), [endDate, startDate])

  React.useEffect(() => {
    if (open) {
      setMonth(new Date(anchorDate.getFullYear(), anchorDate.getMonth(), 1))
    }
  }, [anchorDate, open])

  const today = new Date()

  const rangeLabel = startValue && endValue
    ? `${startValue} - ${endValue}`
    : startValue || endValue

  const selectRange = (range: DateRange | undefined) => {
    onRangeChange({
      start: range?.from ? formatDateValue(range.from) : "",
      end: range?.to ? formatDateValue(range.to) : "",
    })
    if (range?.from && range.to) {
      setOpen(false)
    }
  }

  const selectToday = () => {
    const value = formatDateValue(today)
    onRangeChange({ start: value, end: value })
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm" className="h-8 max-w-full justify-start">
          <CalendarIcon />
          {title}
          {rangeLabel ? (
            <span className="min-w-0 truncate text-xs font-normal text-muted-foreground" title={rangeLabel}>{rangeLabel}</span>
          ) : null}
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-auto p-0" align="start">
        <Calendar
          mode="range"
          selected={selectedRange}
          month={month}
          onMonthChange={setMonth}
          onSelect={selectRange}
          defaultMonth={anchorDate}
          numberOfMonths={1}
        />
        <div className="flex items-center justify-between border-t border-divider px-3 pb-3 pt-3">
          <Button type="button" variant="ghost" size="sm" className="h-8" onClick={selectToday}>
            {todayLabel}
          </Button>
          {rangeLabel ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8"
              onClick={() => {
                onRangeChange({ start: "", end: "" })
                setOpen(false)
              }}
            >
              {clearLabel}
            </Button>
          ) : null}
        </div>
      </PopoverContent>
    </Popover>
  )
}

/** Filters are a draft until Apply. Chips always describe the actual request. */
export function LogFilterBar({
  applied, onApply, onReset, typeOptions, categoryOptions, statusOptions, serverOptions,
  showOriginFilters = true, showSourceFilter, showIpFilter, t,
}: {
  applied: LogFilterValues
  onApply: (values: LogFilterValues) => void
  onReset: () => void
  typeOptions: ServerFilterOption[]
  categoryOptions?: ServerFilterOption[]
  statusOptions: ServerFilterOption[]
  serverOptions?: ServerFilterOption[]
  showOriginFilters?: boolean
  showSourceFilter?: boolean
  showIpFilter?: boolean
  t: (key: string, options?: Record<string, unknown>) => string
}) {
  const displaySourceFilter = showSourceFilter ?? showOriginFilters
  const displayIpFilter = showIpFilter ?? showOriginFilters
  const { t: common } = useTranslation("common")
  const [advanced, setAdvanced] = React.useState(false)
  const [draft, setDraft] = React.useState(applied)
  const searchInputRef = React.useRef<HTMLInputElement>(null)
  const dirty = JSON.stringify(draft) !== JSON.stringify(applied)

  React.useEffect(() => {
    const handleGlobalKey = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      if (document.querySelector("[data-slot='dialog-content'], [role='dialog'], [role='alertdialog']")) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      const input = searchInputRef.current
      if (!input || input.offsetParent === null) return
      event.preventDefault()
      input.focus()
    }
    window.addEventListener("keydown", handleGlobalKey)
    return () => window.removeEventListener("keydown", handleGlobalKey)
  }, [])
  function apply() {
    onApply({ ...draft, source: draft.source.trim(), ip: draft.ip.trim(), keyword: draft.keyword.trim() })
  }
  function handleKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === "Enter" && !event.nativeEvent.isComposing && event.keyCode !== 229) {
      event.preventDefault()
      apply()
    }
  }
  const chips: { key: string; label: string; remove: Partial<LogFilterValues> }[] = []
  const optionFilter = (key: "type" | "category" | "status", title: string, options: ServerFilterOption[]) => (
    <DataTableFacetedFilter title={title} values={draft[key]} options={options}
      onValuesChange={values => setDraft(current => ({ ...current, [key]: values }))} />
  )
  for (const key of ["type", "category", "status"] as const) {
    const options = key === "type" ? typeOptions : key === "category" ? categoryOptions : statusOptions
    for (const item of applied[key]) {
      chips.push({
        key: key + ":" + item,
        label: options?.find(option => option.value === item)?.label || item,
        remove: { [key]: applied[key].filter(value => value !== item) },
      })
    }
  }
  if (applied.server_id) chips.push({
    key: "server_id",
    label: serverOptions?.find(option => option.value === applied.server_id)?.label || applied.server_id,
    remove: { server_id: "" },
  })
  if (applied.start_date || applied.end_date) chips.push({
    key: "range", label: [applied.start_date || "…", applied.end_date || "…"].join(" – "),
    remove: { start_date: "", end_date: "" },
  })
  for (const key of ["keyword", "source", "ip"] as const) {
    if (applied[key]) chips.push({ key, label: applied[key], remove: { [key]: "" } })
  }
  return (
    <div className="flex min-w-0 flex-1 basis-full flex-wrap items-center gap-2">
      <SearchInput ref={searchInputRef} aria-label={t("filterKeywordPlaceholder")} value={draft.keyword}
        placeholder={t("filterKeywordPlaceholder")} onChange={event => setDraft({ ...draft, keyword: event.target.value })}
        onKeyDown={handleKeyDown} className="h-8 w-full sm:w-64" />
      {optionFilter("status", t("filterStatusTitle"), statusOptions)}
      <Button type="button" variant={advanced ? "secondary" : "outline"} size="sm" aria-expanded={advanced}
        onClick={() => setAdvanced(!advanced)}><SlidersHorizontal />{t("moreFilters")}</Button>
      <Button size="sm" onClick={apply} disabled={!dirty}><Search />{t("applyFilters")}</Button>
      {dirty && <Button size="sm" variant="ghost" onClick={() => setDraft(applied)}>{common("cancel")}</Button>}
      {advanced && (
        <div className="flex min-w-0 basis-full flex-wrap items-center gap-2">
          {typeOptions.length > 0 && optionFilter("type", t("filterTypeTitle"), typeOptions)}
          {categoryOptions && optionFilter("category", t("filterCategoryTitle"), categoryOptions)}
          {serverOptions && (
            <DataTableFacetedFilter single title={t("filterServerTitle")} values={draft.server_id ? [draft.server_id] : []}
              options={serverOptions}
              onValuesChange={values => setDraft({ ...draft, server_id: values[0] ?? "" })} />
          )}
          <LogDateRangeFilterButton title={t("filterDateRange")} startValue={draft.start_date} endValue={draft.end_date}
            onRangeChange={range => setDraft({ ...draft, start_date: range.start, end_date: range.end })}
            clearLabel={t("clearServerFilters")} todayLabel={t("filterToday")} />
          {displaySourceFilter && (
            <Input aria-label={t("filterSourcePlaceholder")} value={draft.source} placeholder={t("filterSourcePlaceholder")}
              onChange={event => setDraft({ ...draft, source: event.target.value })}
              onKeyDown={handleKeyDown} className="h-8 w-36 max-w-full" />
          )}
          {displayIpFilter && (
            <Input aria-label={t("filterIpPlaceholder")} value={draft.ip} placeholder={t("filterIpPlaceholder")}
              onChange={event => setDraft({ ...draft, ip: event.target.value })}
              onKeyDown={handleKeyDown} className="h-8 w-52 max-w-full font-mono" />
          )}
        </div>
      )}
      {chips.length > 0 && (
        <ListScroll className="max-h-28 basis-full" contentClassName="flex flex-wrap items-center gap-1">
          {chips.map(chip => (
            <Button key={chip.key} size="sm" variant="secondary" disabled={dirty} className="max-w-full" title={chip.label}
              aria-label={t("clearServerFilters") + ": " + chip.label}
              onClick={() => onApply({ ...applied, ...chip.remove })}>
              <span className="max-w-60 truncate">{chip.label}</span><X />
            </Button>
          ))}
          <Button variant="ghost" size="sm" onClick={onReset}>{t("clearServerFilters")}</Button>
        </ListScroll>
      )}
    </div>
  )
}
