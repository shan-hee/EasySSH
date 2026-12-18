import { RollingNumber } from "@/components/motion/rolling-number"
import { type Ref, useEffect, useRef, useState, type KeyboardEvent } from "react"
import type { VisibilityState } from "@tanstack/react-table"
import { CheckCheck, Copy, Ellipsis, ListChecks, Replace, X, type LucideIcon } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { writeClipboardText } from "@/lib/clipboard"

type Preferences = { multi: boolean; columns: VisibilityState }

function readPreferences(key: string | undefined, defaults: VisibilityState): Preferences {
  const initial = { multi: false, columns: defaults }
  if (!key) return initial
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? "null")
    if (!saved) return initial
    const columns = { ...defaults }
    for (const [id, visible] of Object.entries(saved.columns ?? {})) {
      if (typeof visible === "boolean") columns[id] = visible
    }
    return { multi: saved.multi === true, columns }
  } catch {
    return initial
  }
}

// 只保存展示偏好，行 ID 和业务内容始终留在当前视图。
export function useTablePreferences(tableId?: string, defaults: VisibilityState = {}) {
  const key = tableId ? `easyssh:table:${tableId}` : undefined
  const [initial] = useState(() => readPreferences(key, defaults))
  const [multi, setMulti] = useState(initial.multi)
  const [columns, setColumns] = useState(initial.columns)
  useEffect(() => {
    if (!key) return
    try {
      localStorage.setItem(key, JSON.stringify({ multi, columns }))
    } catch { /* 禁用本地存储时仍可在当前页面调整。 */ }
  }, [key, multi, columns])
  return { multi, setMulti, columns, setColumns }
}

export type BatchAction = {
  label: string
  icon: LucideIcon
  disabled?: boolean
  onSelect: () => void | Promise<void>
}

export interface TableSelection<T> {
  tableId: string
  scope: string
  rowId: (row: T) => string
  rowLabel: (row: T) => string
  actions: (rows: T[], complete: (remaining?: T[]) => void) => BatchAction[]
  busy?: boolean
}

export function MultiSelectToggle({ active, onToggle, disabled, compact, ref }: {
  active: boolean
  onToggle: () => void
  disabled?: boolean
  compact?: boolean
  ref?: Ref<HTMLButtonElement>
}) {
  const { t } = useTranslation("common")
  return (
    <Button ref={ref} type="button" variant={compact ? "ghost" : "outline"} size="icon-sm"
      aria-pressed={active} disabled={disabled} onClick={onToggle}
      title={t("tableMultiSelect")} aria-label={t("tableMultiSelect")}
      className="aria-pressed:border-transparent aria-pressed:bg-surface-selected aria-pressed:text-foreground dark:aria-pressed:bg-surface-selected">
      <ListChecks />
    </Button>
  )
}

export function usePageSelection<T>(
  rows: T[], config: TableSelection<T> | undefined, page: string,
  { multi, setMulti }: ReturnType<typeof useTablePreferences>,
) {
  const { t } = useTranslation("common")
  const triggerRef = useRef<HTMLButtonElement>(null)
  const enabled = !!config && multi
  const scope = JSON.stringify([config?.scope, page])
  const [selection, setSelection] = useState(() => ({ scope, ids: new Set<string>() }))
  const ids = config && enabled ? rows.map(config.rowId) : []
  const selected = new Set(scope === selection.scope ? ids.filter(id => selection.ids.has(id)) : [])
  // 后台刷新仅保留仍在当前页的记录，离开当前筛选范围后不恢复旧选择。
  if (scope !== selection.scope || selected.size !== selection.ids.size) {
    setSelection({ scope, ids: selected })
  }
  const busy = config?.busy ?? false
  const update = (next: string[]) => setSelection({ scope, ids: new Set(next) })
  const clear = () => update([])
  const complete = (remaining: T[] = []) => {
    if (!config) return
    const keep = new Set(remaining.map(config.rowId))
    setSelection(current => current.scope === scope
      ? { scope, ids: new Set([...current.ids].filter(id => keep.has(id))) }
      : current)
  }
  const all = ids.length > 0 && ids.every(id => selected.has(id))
  const toggle = (id: string) => {
    if (busy) return
    update(selected.has(id) ? [...selected].filter(item => item !== id) : [...selected, id])
  }
  const chosen = selected.size ? rows.filter((_, index) => selected.has(ids[index])) : []
  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key !== "Escape" || !selected.size || busy || event.defaultPrevented ||
      event.nativeEvent.isComposing || !event.currentTarget.contains(event.target as Node) ||
      (event.target as Element).closest("input, textarea, [contenteditable=true], [role=combobox]")) return
    event.preventDefault()
    event.stopPropagation()
    clear()
    if ((event.target as Element).closest("[data-selection-bar]")) triggerRef.current?.focus()
  }
  return {
    enabled, onKeyDown, toggle,
    isSelected: (id: string) => selected.has(id),
    trigger: config && (
      <MultiSelectToggle ref={triggerRef} active={multi} disabled={busy}
        onToggle={() => { clear(); setMulti(!multi) }} />
    ),
    head: enabled && (
      <Checkbox className="relative align-middle after:absolute after:-inset-2" checked={all || (selected.size ? "indeterminate" : false)}
        disabled={!ids.length || busy} aria-label={t("tableSelectPage")}
        onCheckedChange={checked => update(checked ? ids : [])} />
    ),
    checkbox: (row: T) => config && enabled && (
      <Checkbox className="relative align-middle after:absolute after:-inset-2" checked={selected.has(config.rowId(row))}
        disabled={busy} aria-label={t("tableSelectRow", { name: config.rowLabel(row) })}
        onCheckedChange={() => toggle(config.rowId(row))} />
    ),
    bar: config && selected.size > 0 && (
      <SelectionBar count={selected.size} busy={busy} clear={() => { clear(); triggerRef.current?.focus() }} actions={[
        ...config.actions(chosen, complete),
        { label: t("tableSelectPage"), icon: CheckCheck, disabled: all, onSelect: () => update(ids) },
        { label: t("tableInvertPage"), icon: Replace, onSelect: () => update(ids.filter(id => !selected.has(id))) },
      ]} />
    ),
  }
}

export function useCopySelection() {
  const { t } = useTranslation("common")
  return (label: string, values: string[]): BatchAction => ({
    label, icon: Copy,
    onSelect: async () => {
      try {
        await writeClipboardText(values.join("\n"))
        toast.success(t("tableCopied", { count: values.length }))
      } catch {
        toast.error(t("tableCopyFailed"))
      }
    },
  })
}

export function SelectionBar({ count, actions, clear, busy }: {
  count: number
  actions: BatchAction[]
  clear: () => void
  busy: boolean
}) {
  const { t } = useTranslation("common")
  return (
    <div className="@container/batch pointer-events-none absolute inset-x-2 bottom-4 z-10 flex justify-center">
      <div data-selection-bar onMouseDown={event => event.stopPropagation()} role="group" aria-label={t("tableBatch")} aria-busy={busy}
        className="pointer-events-auto flex max-w-full items-center gap-1 rounded-xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-border motion-safe:animate-in motion-safe:fade-in motion-safe:slide-in-from-bottom-1">
        <span role="status" className="truncate px-2 text-xs font-medium tabular-nums"><RollingNumber value={t("tableSelectedRows", { count })} /></span>
        {actions.slice(0, 2).map(({ label, icon: Icon, disabled, onSelect }) => (
          <Button key={label} type="button" variant="ghost" size="sm" disabled={busy || disabled}
            aria-label={label} title={label} className="px-2" onClick={() => void onSelect()}>
            <Icon /><span className="hidden @min-[32rem]/batch:inline">{label}</span>
          </Button>
        ))}
        {actions.length > 2 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="ghost" size="icon-sm" disabled={busy} title={t("tableBatch")} aria-label={t("tableBatch")}><Ellipsis /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="end">
              {actions.slice(2).map(({ label, icon: Icon, disabled, onSelect }) => (
                <DropdownMenuItem key={label} disabled={busy || disabled} onSelect={() => void onSelect()}>
                  <Icon />{label}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <Button type="button" variant="ghost" size="icon-sm" disabled={busy} onClick={clear}
          title={t("tableClearSelection")} aria-label={t("tableClearSelection")}><X /></Button>
      </div>
    </div>
  )
}
