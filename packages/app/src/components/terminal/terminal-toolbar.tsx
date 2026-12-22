import { useContext, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { Ellipsis, Search, X, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { PopoverAnchor, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { RollingNumber } from "@/components/motion/rolling-number"
import type { TerminalPanelPosition } from "@/stores/tab-ui-store"
import { cn } from "@/lib/utils"
import { PanelActions, PanelActionsContext } from "./terminal-panel-header"

export interface ToolSlot {
  open: boolean
  onOpenChange: (open: boolean) => void
  overflow: boolean
  compact: boolean
}

type Tool = {
  id: string
  label: string
  icon: ReactNode
  pressed?: boolean
  disabled?: boolean
  preload?: () => void
  metric?: "RTT" | "Docker"
  detail?: ReactNode
} & ({ run: () => void } | { render: (slot: ToolSlot) => ReactNode })

const buttonStyle = "size-6 shrink-0 rounded-md text-muted-foreground transition-colors hover:text-foreground aria-pressed:bg-surface-selected aria-pressed:text-foreground data-[state=open]:bg-surface-selected data-[state=open]:text-foreground [&_svg]:size-3.5"

// Array order sets overflow priority. Metric labels collapse before any tool moves into the menu.
export function TerminalToolbar({ tools }: { tools: (Tool | false | undefined | null)[] }) {
  const { t } = useTranslation("terminal")
  const root = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [active, setActive] = useState<string | null>(null)
  const selected = useRef(false)
  const moreButton = useRef<HTMLButtonElement>(null)
  useLayoutEffect(() => {
    const node = root.current!
    const measure = () => setWidth(node.clientWidth)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  const items = tools.filter((tool): tool is Tool => !!tool)
  if (active && !items.some(tool => tool.id === active)) setActive(null)
  const slots = Math.max(1, Math.floor((width - 8) / 28))
  const compact = width < items.reduce((sum, tool) => sum + (tool.metric === "RTT" ? 84 : tool.metric ? 82 : 28), 8)
  const limit = items.length > slots ? slots - 1 : items.length
  const more = items.slice(limit)
  return (
    <div ref={root} data-terminal-toolbar className="relative flex h-8 min-w-0 w-full shrink-0 items-center gap-1 px-1.5 text-sm">
      {items.map((tool, index) => {
        const overflow = index >= limit
        const onOpenChange = (open: boolean) => setActive(current => open ? tool.id : current === tool.id ? null : current)
        if (overflow && "run" in tool) return null
        return (
          <div key={tool.id} className={cn("flex shrink-0", overflow && "absolute right-1.5 pointer-events-none")}>
            {"render" in tool ? tool.render({ open: active === tool.id, onOpenChange, overflow, compact }) : (
              <Button variant="ghost" size="icon" className={cn(buttonStyle, !compact && !!tool.detail && "w-auto gap-1 px-1.5")} title={tool.label} aria-label={tool.label}
                aria-pressed={tool.pressed} disabled={tool.disabled} onPointerEnter={tool.preload} onFocus={tool.preload}
                onClick={tool.run}>
                {tool.icon}{!compact && tool.detail}
              </Button>
            )}
          </div>
        )
      })}
      {more.length > 0 && (
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button ref={moreButton} variant="ghost" size="icon" className={cn(buttonStyle, "ml-auto")} title={t("moreTools")} aria-label={t("moreTools")}>
              <Ellipsis />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={event => {
            if (selected.current) event.preventDefault()
            selected.current = false
          }}>
            {more.map(tool => (
              <DropdownMenuItem key={tool.id} disabled={tool.disabled} className={cn(tool.pressed && "bg-surface-selected")}
                onSelect={() => {
                  selected.current = true
                  moreButton.current?.focus({ preventScroll: true })
                  if ("run" in tool) tool.run()
                  else setActive(tool.id)
                }}>
                {tool.icon}{tool.label}
              </DropdownMenuItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>
      )}
    </div>
  )
}

// Keep the tool mounted across split resizing. An overflowed popover follows the menu button.
export function ToolTrigger({ slot, label, children, detail }: {
  slot: ToolSlot
  label: string
  children: ReactNode
  detail?: ReactNode
}) {
  if (slot.overflow) return <PopoverAnchor className="size-6" />
  const expanded = !!detail && !slot.compact
  return (
    <PopoverTrigger asChild>
      <Button variant="ghost" size="icon" title={label} aria-label={label}
        className={cn(buttonStyle, expanded && "w-auto gap-1 px-1.5")}>
        {children}{expanded && detail}
      </Button>
    </PopoverTrigger>
  )
}

export function ToolMetric({ label, value, color }: { label: "RTT" | "Docker"; value: string; color: string }) {
  return (
    <span className={cn("flex flex-col items-start text-left leading-none", label === "RTT" ? "w-[50px] [word-spacing:-1.5px]" : "w-12")}>
      <span className="text-[9px] leading-[10px] font-semibold text-muted-foreground uppercase">{label}</span>
      <span className={cn("max-w-full truncate text-[11px] leading-3 font-medium tabular-nums", color)}>
        <RollingNumber value={value} />
      </span>
    </span>
  )
}

export function ToolSurface({ className, ...props }: React.ComponentProps<typeof PopoverContent>) {
  return <PopoverContent align="start" sideOffset={8} collisionPadding={12}
    className={cn("flex max-h-[var(--radix-popover-content-available-height)] w-[42rem] max-w-[calc(100vw-24px)] flex-col overflow-hidden rounded-xl border-0 p-0 shadow-xl ring-1 ring-border motion-reduce:animate-none", className)}
    {...props} />
}

export interface ToolDock {
  key: "docker" | "scripts" | "system"
  active: boolean
  position: TerminalPanelPosition
  close: () => void
}

export function ToolHeader({ title, target, tabs, search, onSearch, placeholder, refreshing, refresh, extraActions, dock }: {
  title: string
  target: string
  tabs?: ReactNode
  search?: string
  onSearch?: (value: string) => void
  placeholder?: string
  refreshing?: boolean
  refresh?: () => void
  extraActions?: ReactNode
  dock: ToolDock
}) {
  const { t } = useTranslation("common")
  const docked = !!useContext(PanelActionsContext)
  const actionContent = (
    <div className="flex h-full min-w-0 items-center gap-0.5 text-muted-foreground">
      {onSearch && <div className={cn("relative min-w-0", docked ? "w-[clamp(3rem,32cqw,11rem)]" : "w-40")}>
        <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
        <Input className="h-6 border-transparent bg-muted/60 pl-7 pr-1 text-xs shadow-none md:text-xs" value={search}
          onChange={event => onSearch(event.target.value)} placeholder={placeholder} aria-label={placeholder} />
      </div>}
      {extraActions}
      {refresh && <Button variant="ghost" size="icon-sm" disabled={refreshing} title={t("refresh")} aria-label={t("refresh")} onClick={refresh}>
        <RefreshCw className={cn("size-3.5", refreshing && "motion-safe:animate-spin")} />
      </Button>}
    </div>
  )
  if (docked) return (
    <>
      <PanelActions tool={dock.key}>
        <div className="flex h-full min-w-0 items-center gap-2">
          {target && <span className="hidden max-w-40 truncate text-xs text-muted-foreground @min-[42rem]/panelbar:block" title={target}>{target}</span>}
          {actionContent}
        </div>
      </PanelActions>
      {tabs && <div className="flex min-w-0 shrink-0 items-center overflow-x-auto px-2 pb-1 [scrollbar-width:none]">{tabs}</div>}
    </>
  )
  return (
    <div className="flex shrink-0 flex-wrap items-center gap-1 px-2 py-1">
      <h3 className="min-w-0 truncate px-1 text-sm font-medium">{title}</h3>
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={target}>{target}</span>
      {actionContent}
      <Button variant="ghost" size="icon-sm" title={t("close")} aria-label={t("close")} onClick={dock.close}><X /></Button>
      {tabs && <div className="w-full overflow-x-auto [scrollbar-width:none]">{tabs}</div>}
    </div>
  )
}
