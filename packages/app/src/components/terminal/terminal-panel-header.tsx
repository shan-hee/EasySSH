import { createContext, useContext, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type PointerEvent, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Maximize2, Minimize2, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { SessionContentSlot } from "@/components/tabs/session-content-host"
import { Button } from "@/components/ui/button"
import { terminalPanels, type TerminalPanelKey as Key, type TerminalPanelPosition as Region } from "@/stores/tab-ui-store"
import { PanelPositionControl } from "./panel-position-control"
import { cn } from "@/lib/utils"

// The tool owns its controls and state. The active region supplies their DOM location.
export const PanelActionsContext = createContext<((key: Key) => HTMLElement) | null>(null)

export function PanelActions({ tool, children }: { tool: Key; children: ReactNode }) {
  const host = useContext(PanelActionsContext)
  return host ? createPortal(children, host(tool)) : children
}

type Drop = { region: Region; style: CSSProperties; layout: HTMLElement }

const OUTER_EDGE_MARGIN = 48
const TOP_EDGE_MARGIN = 72
const TIGHT_EDGE_PX = 48

function dropTarget(layout: HTMLElement, x: number, y: number, sourceRegion: Region): Drop | null {
  const box = layout.getBoundingClientRect()
  if (
    x < box.left - OUTER_EDGE_MARGIN ||
    x > box.right + OUTER_EDGE_MARGIN ||
    y < box.top - TOP_EDGE_MARGIN ||
    y > box.bottom + OUTER_EDGE_MARGIN
  ) {
    return null
  }

  const outsideBox = x < box.left || x > box.right || y < box.top || y > box.bottom
  const under = outsideBox
    ? null
    : document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-panel-header], [data-terminal-panel]")
  const underHeader = under && layout.contains(under) ? (under.dataset.panelHeader as Region | undefined) : undefined
  const existing = under && layout.contains(under)
    ? ((under.dataset.panelHeader ?? under.dataset.terminalPanel) as Region | undefined)
    : undefined

  // 指针仍在源面板标签栏内时不触发换区，避免轻碰标签误切。
  if (underHeader === sourceRegion) return null

  const threshold: Record<Region, number> = {
    left: Math.max(120, Math.min(box.width * 0.3, 360)),
    right: Math.max(120, Math.min(box.width * 0.3, 360)),
    top: Math.max(100, Math.min(box.height * 0.3, 240)),
    bottom: Math.max(100, Math.min(box.height * 0.3, 240)),
  }

  const edge: Record<Region, number> = {
    left: Math.max(0, x - box.left),
    right: Math.max(0, box.right - x),
    top: Math.max(0, y - box.top),
    bottom: Math.max(0, box.bottom - y),
  }

  let region: Region | null
  if (underHeader && underHeader !== sourceRegion) {
    region = underHeader
  } else {
    const insideSourceBody = existing === sourceRegion
    const candidates = (Object.keys(edge) as Region[])
      .filter((r) => {
        if (r === sourceRegion || edge[r] > threshold[r]) return false
        if (!insideSourceBody) return true
        // 在左右侧栏内向下拖到底部时允许直接触发底部停靠；其余边缘在离开源面板或贴边时触发。
        if ((sourceRegion === "left" || sourceRegion === "right") && r === "bottom") return true
        return edge[r] <= TIGHT_EDGE_PX
      })
      .sort((a, b) => edge[a] / threshold[a] - edge[b] / threshold[b])

    const bestEdge = candidates[0] ?? null
    const tightEdge = bestEdge && edge[bestEdge] <= Math.min(TIGHT_EDGE_PX, threshold[bestEdge] * 0.35) ? bestEdge : null

    if (tightEdge) {
      region = tightEdge
    } else if (existing && existing !== sourceRegion) {
      region = existing
    } else {
      region = bestEdge
    }
  }

  if (!region || region === sourceRegion) return null
  const header = layout.querySelector<HTMLElement>(`[data-panel-header="${region}"]`)
  const body = layout.querySelector<HTMLElement>(`[data-terminal-panel="${region}"]:not([aria-hidden="true"])`)
  if (header && body && body.offsetHeight && header.offsetHeight) {
    return { region, layout, style: { left: header.offsetLeft, top: header.offsetTop, width: header.offsetWidth, height: header.offsetHeight + body.offsetHeight } }
  }
  const side = region === "left" || region === "right"
  return { region, layout, style: side ? { [region]: 0, top: 0, bottom: 0, width: "30%" } : { [region]: 0, left: 0, right: 0, height: "30%" } }
}

export function TerminalPanelHeader({ region, group, active, style, maximized, onMaximize, onSelect, onClose, onMove }: {
  region: Region
  group: Key[]
  active: Key
  style: CSSProperties
  maximized: boolean
  onMaximize: () => void
  onSelect: (key: Key) => void
  onClose: (key: Key) => void
  onMove: (key: Key, to: Region) => void
}) {
  const { t } = useTranslation("terminal")
  const host = useContext(PanelActionsContext)!
  const strip = useRef<HTMLDivElement>(null)
  const pointer = useRef<{ id: number; x: number; y: number; dragging: boolean } | null>(null)
  const ignoreClick = useRef(false)
  const [preview, setPreview] = useState<Drop | null>(null)
  const layout = () => strip.current?.closest<HTMLElement>("[data-terminal-layout]")
  const zoom = t(maximized ? "panelRestore" : "panelMaximize")
  const close = t("panelClose", { name: t(terminalPanels[active].label) })
  const ZoomIcon = maximized ? Minimize2 : Maximize2

  useLayoutEffect(() => {
    const row = strip.current
    const item = row?.querySelector<HTMLElement>('[aria-pressed="true"]')
    if (!row || !item) return
    const reveal = () => {
      if (item.offsetLeft < row.scrollLeft) row.scrollLeft = item.offsetLeft
      else if (item.offsetLeft + item.offsetWidth > row.scrollLeft + row.clientWidth)
        row.scrollLeft = item.offsetLeft + item.offsetWidth - row.clientWidth
    }
    reveal()
    const observer = new ResizeObserver(reveal)
    observer.observe(row)
    return () => observer.disconnect()
  }, [active, group.length])

  const cancel = () => {
    pointer.current = null
    setPreview(null)
  }
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || !pointer.current?.dragging) return
      event.preventDefault()
      event.stopPropagation()
      cancel()
    }
    window.addEventListener("keydown", escape, true)
    window.addEventListener("blur", cancel)
    return () => {
      window.removeEventListener("keydown", escape, true)
      window.removeEventListener("blur", cancel)
    }
  }, [])

  const destination = (event: PointerEvent) => {
    const root = layout()
    return root ? dropTarget(root, event.clientX, event.clientY, region) : null
  }
  return (
    <div data-panel-header={region} style={style} className="@container/panelbar relative z-[54] flex h-8 min-w-0 select-none items-center gap-1 self-start px-1"
      onDoubleClick={event => {
        if (event.button === 0 && event.target instanceof Element && event.currentTarget.contains(event.target) &&
          !event.target.closest("[data-panel-controls]")) onMaximize()
      }}>
      <div ref={strip} role="group" aria-label={t(`panelPosition_${region}`)}
        aria-keyshortcuts="Alt+Shift+ArrowLeft Alt+Shift+ArrowRight"
        className="relative flex min-w-0 flex-1 items-center gap-0.5 overflow-x-auto [scrollbar-width:none]"
        onWheel={event => {
          if (!event.deltaX && strip.current && strip.current.scrollWidth > strip.current.clientWidth)
            strip.current.scrollLeft += event.deltaY
        }}>
        {group.map((key, index) => {
          const label = t(terminalPanels[key].label)
          return (
            <button key={key} type="button" data-panel-tab={key} aria-pressed={active === key} aria-label={label}
              title={`${label} · ${t("panelTabHint")}`} tabIndex={active === key ? 0 : -1}
              className="relative h-7 shrink-0 touch-none cursor-grab rounded-md px-2 text-xs text-muted-foreground transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring active:cursor-grabbing aria-pressed:font-medium aria-pressed:text-foreground motion-reduce:transition-none"
              onMouseDown={event => { if (event.button === 1) event.preventDefault() }}
              onAuxClick={event => {
                if (event.button !== 1) return
                event.preventDefault()
                event.stopPropagation()
                onClose(key)
              }}
              onPointerDown={event => {
                if (event.button === 1) event.preventDefault()
                if (event.button !== 0 || !event.isPrimary) return
                ignoreClick.current = false
                pointer.current = { id: event.pointerId, x: event.clientX, y: event.clientY, dragging: false }
                event.currentTarget.setPointerCapture(event.pointerId)
              }}
              onPointerMove={event => {
                const start = pointer.current
                if (!start || start.id !== event.pointerId) return
                if (!start.dragging && Math.hypot(start.x - event.clientX, start.y - event.clientY) < 6) return
                start.dragging = true
                ignoreClick.current = true
                const next = destination(event)
                setPreview(previous => previous?.region === next?.region ? previous : next)
              }}
              onPointerUp={event => {
                const start = pointer.current
                if (!start || start.id !== event.pointerId) return
                const next = start.dragging && destination(event)
                cancel()
                if (next) onMove(key, next.region)
              }}
              onLostPointerCapture={cancel} onPointerCancel={cancel}
              onClick={event => {
                if (!event.detail || !ignoreClick.current) onSelect(key)
                ignoreClick.current = false
              }}
              onKeyDown={event => {
                if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return
                const next = event.key === "ArrowRight" ? (index + 1) % group.length :
                  event.key === "ArrowLeft" ? (index + group.length - 1) % group.length :
                  event.key === "Home" ? 0 : event.key === "End" ? group.length - 1 : -1
                if (next < 0 && event.key !== "Delete") return
                event.preventDefault()
                event.stopPropagation()
                if (next < 0) { if (!event.repeat) onClose(key); return }
                onSelect(group[next])
                strip.current?.querySelector<HTMLElement>(`[data-panel-tab="${group[next]}"]`)?.focus()
              }}>
              {label}
              <span className={cn("absolute inset-x-2 bottom-0 h-0.5 rounded-full bg-foreground transition-opacity motion-reduce:transition-none", active !== key && "opacity-0")} />
            </button>
          )
        })}
      </div>
      <div data-panel-controls className="flex h-full min-w-0 max-w-[44%] items-center overflow-x-auto text-muted-foreground [scrollbar-width:none] [&_button]:size-6 [&_button_svg]:size-3.5">
        <SessionContentSlot host={host(active)} />
      </div>
      <div data-panel-controls className="flex shrink-0 items-center text-muted-foreground @max-[15rem]/panelbar:[&>button:nth-last-child(2)]:hidden [&_button]:size-6 [&_svg]:size-3.5">
        <PanelPositionControl position={region} onChange={to => onMove(active, to)} />
        <Button variant="ghost" size="icon" aria-label={zoom} title={zoom} onClick={onMaximize}><ZoomIcon /></Button>
        <Button variant="ghost" size="icon" aria-label={close} title={close} onClick={() => onClose(active)}><X /></Button>
      </div>
      {preview && createPortal(
        <div aria-hidden className="pointer-events-none absolute z-[70] grid place-items-center rounded-lg bg-primary/10 ring-1 ring-inset ring-primary/40 motion-safe:animate-in motion-safe:fade-in" style={preview.style}>
          <span className="rounded-md bg-popover px-2 py-1 text-xs text-popover-foreground shadow-md">{t(`panelPosition_${preview.region}`)}</span>
        </div>, preview.layout)}
    </div>
  )
}
