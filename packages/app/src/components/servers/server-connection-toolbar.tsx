import { useRef, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { LayoutGrid, List, Search, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip"

export type ServerViewMode = "grid" | "list"

/** Shared server-list controls; the caller owns data loading and permitted actions. */
export function ServerConnectionToolbar({
  search, onSearchChange, viewMode, onViewModeChange, total,
  groups = [], activeGroup = "all", onGroupChange, disabled = false, actions,
}: {
  search: string
  onSearchChange: (value: string) => void
  viewMode: ServerViewMode
  onViewModeChange: (value: ServerViewMode) => void
  total: number | string
  groups?: readonly (readonly [string, string, number])[]
  activeGroup?: string
  onGroupChange?: (id: string) => void
  disabled?: boolean
  actions?: ReactNode
}) {
  const { t } = useTranslation("servers")
  const searchInput = useRef<HTMLInputElement>(null)
  return (
    <div className="max-h-[50%] min-h-0 shrink-0 space-y-2.5 overflow-auto px-0.5 py-1">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="relative min-w-0 grow basis-64 sm:max-w-md">
          <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-1/2 z-10 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            ref={searchInput}
            aria-label={t("searchPlaceholder")}
            placeholder={t("searchPlaceholder")}
            className="px-9 text-foreground"
            value={search}
            onChange={(event) => onSearchChange(event.target.value)}
            disabled={disabled}
          />
          {search && <Button disabled={disabled} type="button" variant="ghost" size="icon-sm" className="absolute top-1/2 right-0.5 -translate-y-1/2"
            aria-label={t("clearSearch")} title={t("clearSearch")} onClick={() => { onSearchChange(""); searchInput.current?.focus({ preventScroll: true }) }}><X /></Button>}
        </div>
        <div className="flex min-w-0 flex-wrap items-center justify-end gap-2">
          <div className="flex items-center gap-0.5">
            {(["grid", "list"] as const).map((mode) => (
              <Tooltip key={mode}>
                <TooltipTrigger asChild>
                  <Button
                    type="button"
                    variant={viewMode === mode ? "secondary" : "ghost"}
                    size="icon-sm"
                    className="size-8 pointer-coarse:size-10"
                    disabled={disabled}
                    onClick={() => onViewModeChange(mode)}
                    aria-label={t(mode === "grid" ? "viewGridTooltip" : "viewListTooltip")}
                    aria-pressed={viewMode === mode}
                  >
                    {mode === "grid" ? <LayoutGrid className="size-4" /> : <List className="size-4" />}
                  </Button>
                </TooltipTrigger>
                <TooltipContent side="bottom">{t(mode === "grid" ? "viewGridTooltip" : "viewListTooltip")}</TooltipContent>
              </Tooltip>
            ))}
          </div>
          {actions}
        </div>
      </div>
      <div className="flex items-center gap-0.5 overflow-x-auto py-1 scrollbar-custom">
        {[["all", t("tabAll"), total] as const, ...groups].map(([id, label, count]) => (
          <Button
            key={id}
            type="button"
            variant={activeGroup === id ? "secondary" : "ghost"}
            data-server-group-selected={activeGroup === id}
            aria-pressed={activeGroup === id}
            size="sm"
            className="h-8 max-w-56 shrink-0 pointer-coarse:min-h-10"
            title={label}
            onClick={() => onGroupChange?.(id)}
            disabled={disabled}
          >
            <span className="truncate">{label}</span><span className="text-xs tabular-nums text-muted-foreground">{count}</span>
          </Button>
        ))}
      </div>
    </div>
  )
}
