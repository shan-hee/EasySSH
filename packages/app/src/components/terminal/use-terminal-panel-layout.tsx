import { useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent } from "react"
import { useTranslation } from "react-i18next"
import type { SshWorkspacePreferenceAdapter } from "@/lib/session/workspace"
import { terminalPanelKeys, terminalPanels, type TerminalPanelKey, type TerminalPanelPosition as Region } from "@/stores/tab-ui-store"
import { TerminalPanelHeader } from "./terminal-panel-header"
import { cn } from "@/lib/utils"

const defaults = { left: 280, right: 420, top: 220, bottom: 280 }
const regions = Object.keys(defaults) as Region[]
const cells: Record<Region, CSSProperties> = {
  left: { gridColumn: 1, gridRow: 2 },
  right: { gridColumn: 3, gridRow: 2 },
  top: { gridColumn: "1 / -1", gridRow: 1 },
  bottom: { gridColumn: "1 / -1", gridRow: 3 },
}
const opposite = { left: "right", right: "left", top: "bottom", bottom: "top" } as const
const isSide = (region: Region) => region === "left" || region === "right"
const preferenceKey = (region: Region) => `terminal-dock-${region}-size`

function readSizes(preferences?: SshWorkspacePreferenceAdapter) {
  const sizes = { ...defaults }
  for (const region of regions) {
    const value = Number(preferences?.getString(preferenceKey(region)))
    if (Number.isFinite(value) && value > 0) sizes[region] = value
  }
  return sizes
}

/** A region owns one track and one handle. Changing its active tool never moves the terminal. */
export function useTerminalPanelLayout({ enabled, controlsEnabled, keyboardActive, positions, recent, onSelect, onClose, onMove, onFocusTerminal, preferences }: {
  enabled: boolean
  controlsEnabled: boolean
  keyboardActive: boolean
  onClose: (key: TerminalPanelKey) => void
  onMove: (key: TerminalPanelKey, region: Region) => void
  onFocusTerminal: () => void
  positions: Partial<Record<TerminalPanelKey, Region | false>>
  recent: TerminalPanelKey[]
  onSelect: (key: TerminalPanelKey) => void
  preferences?: SshWorkspacePreferenceAdapter
}) {
  const { t } = useTranslation("terminal")
  const [element, setElement] = useState<HTMLDivElement | null>(null)
  const [bounds, setBounds] = useState({ width: 0, height: 0 })
  const [sizes, setSizes] = useState(() => readSizes(preferences))
  const [zoom, setZoom] = useState<Region | null>(null)
  const [resizing, setResizing] = useState<Region | null>(null)
  const dragFrame = useRef<number | null>(null)
  const drag = useRef<{
    region: Region
    coordinate: number
    size: number
    next: number
    min: number
    max: number
    direction: number
    peerSize: number
  } | null>(null)

  useEffect(() => { setSizes(readSizes(preferences)) }, [preferences])
  useLayoutEffect(() => {
    if (!enabled || !element) return
    const measure = () => {
      const { clientWidth: width, clientHeight: height } = element
      setBounds(previous => previous.width === width && previous.height === height ? previous : { width, height })
    }
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [element, enabled])

  const groups: Record<Region, TerminalPanelKey[]> = { left: [], right: [], top: [], bottom: [] }
  for (const key of terminalPanelKeys) {
    const region = positions[key]
    if (region) groups[region].push(key)
  }
  const occupied = regions.filter(region => groups[region].length > 0)
  const layoutKey = occupied.join(",")
  const active = (region: Region) => recent.find(key => groups[region].includes(key)) ?? groups[region][0]
  const overlay = enabled ? undefined : recent.find(key => positions[key]) ?? terminalPanelKeys.find(key => positions[key])
  // Selecting another region from the toolbar must reveal it, even during zoom.
  const latestRegion = positions[recent[0]]
  const maximized = enabled && zoom && occupied.includes(zoom) && (!latestRegion || latestRegion === zoom) ? zoom : null
  useLayoutEffect(() => {
    if (zoom && !maximized) setZoom(null)
  }, [zoom, maximized])
  const restore = useCallback(() => setZoom(null), [])
  const shown = (key: TerminalPanelKey) => {
    const region = positions[key]
    return !!region && (enabled ? (!maximized || maximized === region) && active(region) === key : overlay === key)
  }
  useEffect(() => {
    drag.current = null
    setResizing(null)
    return () => {
      if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current)
      dragFrame.current = null
    }
  }, [enabled, controlsEnabled, maximized, layoutKey, bounds.width, bounds.height])
  useEffect(() => {
    if (!resizing) return
    const { cursor, userSelect } = document.body.style
    document.body.style.cursor = isSide(resizing) ? "col-resize" : "row-resize"
    document.body.style.userSelect = "none"
    return () => {
      document.body.style.cursor = cursor
      document.body.style.userSelect = userSelect
    }
  }, [resizing])

  const budget = {
    width: bounds.width - Math.min(bounds.width / 2, Math.max(320, bounds.width * 0.3)),
    height: bounds.height - Math.min(bounds.height / 2, Math.max(160, bounds.height * 0.4)),
  }
  const fitted = { left: 0, right: 0, top: 0, bottom: 0 }
  for (const region of occupied) fitted[region] = sizes[region]
  // Compress both edges proportionally without writing a temporary split size to preferences.
  for (const [first, second, available] of [["left", "right", budget.width], ["top", "bottom", budget.height]] as const) {
    const total = fitted[first] + fitted[second]
    if (total > available) {
      fitted[first] = Math.round(available * fitted[first] / total)
      fitted[second] = available - fitted[first]
    }
  }
  const gridStyle: CSSProperties = enabled ? {
    gridTemplateColumns: `${fitted.left}px minmax(0, 1fr) ${fitted.right}px`,
    gridTemplateRows: `${fitted.top}px minmax(0, 1fr) ${fitted.bottom}px`,
  } : { gridTemplateColumns: "minmax(0, 1fr)", gridTemplateRows: "minmax(0, 1fr)" }
  const cell = (region: Region) => maximized === region ? { gridColumn: "1 / -1", gridRow: "1 / -1" } : cells[region]
  const placement = (key: TerminalPanelKey): CSSProperties | undefined => {
    if (!enabled) return undefined
    const region = positions[key]
    if (!region || !shown(key)) return { display: "none" }
    return { ...cell(region), marginTop: "2rem", height: "calc(100% - 2rem)" }
  }

  const focusTab = (key: TerminalPanelKey) => {
    requestAnimationFrame(() => element?.querySelector<HTMLElement>(`[data-panel-tab="${key}"]`)?.focus({ preventScroll: true }))
  }
  const close = (key: TerminalPanelKey) => {
    const region = positions[key]
    if (!region) return
    const focused = document.activeElement
    const needsFocus = keyboardActive && focused && element?.contains(focused) && (
      focused.closest(`[data-panel-tab="${key}"]`) ||
      (key === active(region) && focused.closest(`[data-panel-header="${region}"], [data-terminal-panel="${region}"]`))
    )
    onClose(key)
    if (!needsFocus) return
    const next = [...recent, ...groups[region]].find(item => item !== key && positions[item] === region)
    if (next) focusTab(next)
    else requestAnimationFrame(onFocusTerminal)
  }
  const switchPanel = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!enabled || !controlsEnabled || !keyboardActive || !event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey ||
      event.defaultPrevented || event.nativeEvent.isComposing || !(event.target instanceof Element) ||
      !event.currentTarget.contains(event.target) || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return
    if (event.target.closest('input, textarea:not(.xterm-helper-textarea), select, [contenteditable="true"], .monaco-editor, [role="dialog"], [role="menu"]')) return
    const keys = occupied.flatMap(region => groups[region])
    if (!keys.length) return
    const owner = event.target.closest<HTMLElement>("[data-panel-header], [data-terminal-panel]")
    const region = (owner?.dataset.panelHeader ?? owner?.dataset.terminalPanel) as Region | undefined
    const current = region ? active(region) : recent.find(key => positions[key])
    const step = event.key === "ArrowRight" ? 1 : -1
    const index = current ? keys.indexOf(current) : step === 1 ? -1 : 0
    const next = keys[(index + step + keys.length) % keys.length]
    event.preventDefault()
    event.stopPropagation()
    onSelect(next)
    focusTab(next)
  }

  const tabs = enabled && controlsEnabled && occupied.map(region => (!maximized || region === maximized) && (
    <TerminalPanelHeader key={region} region={region} group={groups[region]} active={active(region)}
      style={cell(region)} maximized={region === maximized} onSelect={onSelect} onClose={close}
      onMaximize={() => {
        if (!maximized) onSelect(active(region))
        setZoom(maximized ? null : region)
      }}
      onMove={(key, to) => {
        if (to === region) return
        restore()
        onMove(key, to)
        focusTab(key)
      }} />
  ))

  // Freeze the opposite edge while resizing in a constrained split.
  const resize = (region: Region, size: number, peerSize: number) => {
    setSizes(previous => ({
      ...previous,
      [opposite[region]]: peerSize || previous[opposite[region]],
      [region]: size,
    }))
  }
  const commit = (region: Region, size: number, peerSize: number) => {
    resize(region, size, peerSize)
    void preferences?.setString(preferenceKey(region), String(size))
  }
  const endResize = () => {
    const current = drag.current
    if (!current) return
    if (dragFrame.current !== null) cancelAnimationFrame(dragFrame.current)
    dragFrame.current = null
    drag.current = null
    setResizing(null)
    if (current.next !== current.size) commit(current.region, current.next, current.peerSize)
    else resize(current.region, current.size, current.peerSize)
  }
  const moveResize = (event: PointerEvent<HTMLDivElement>) => {
    const current = drag.current
    if (!current) return
    const coordinate = isSide(current.region) ? event.clientX : event.clientY
    current.next = Math.max(current.min, Math.min(current.max, current.size + (coordinate - current.coordinate) * current.direction))
    if (dragFrame.current !== null) return
    dragFrame.current = requestAnimationFrame(() => {
      dragFrame.current = null
      resize(current.region, current.next, current.peerSize)
    })
  }
  const handles = enabled && controlsEnabled && !maximized && occupied.map(region => {
    const side = isSide(region)
    const peer = opposite[region]
    const available = side ? budget.width : budget.height
    const size = fitted[region]
    const min = Math.min(side ? 180 : 100, size, available / (fitted[peer] ? 3 : 2))
    const max = Math.max(size, available - fitted[peer])
    const direction = region === "left" || region === "top" ? 1 : -1
    const label = t("resizeDockedPanel", { panel: t(terminalPanels[active(region)].label) })
    return <div key={region} className="pointer-events-none relative z-[55] min-h-0 min-w-0" style={cells[region]}>
      <div
        role="separator"
        tabIndex={0}
        aria-label={label}
        title={label}
        aria-orientation={side ? "vertical" : "horizontal"}
        aria-valuemin={Math.floor(min)}
        aria-valuemax={Math.ceil(max)}
        aria-valuenow={Math.round(size)}
        className={cn(
          "pointer-events-auto absolute touch-none select-none rounded-sm transition-colors hover:bg-primary/30 focus-visible:bg-primary/30 focus-visible:outline-none",
          side ? "inset-y-0 w-1.5 cursor-col-resize" : "inset-x-0 h-1.5 cursor-row-resize",
          region === "left" && "right-0", region === "right" && "left-0",
          region === "top" && "bottom-0", region === "bottom" && "top-0",
          resizing === region && "bg-primary/40",
        )}
        onPointerDown={event => {
          if (event.button !== 0 || drag.current) return
          event.preventDefault()
          event.stopPropagation()
          event.currentTarget.setPointerCapture(event.pointerId)
          drag.current = { region, min, max, direction, size, next: size, peerSize: fitted[peer], coordinate: side ? event.clientX : event.clientY }
          setResizing(region)
        }}
        onPointerMove={moveResize}
        onPointerUp={event => {
          moveResize(event)
          endResize()
          if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={endResize}
        onLostPointerCapture={endResize}
        onKeyDown={event => {
          const delta = side
            ? event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0
            : event.key === "ArrowDown" ? 1 : event.key === "ArrowUp" ? -1 : 0
          if (!delta) return
          event.preventDefault()
          event.stopPropagation()
          commit(region, Math.max(min, Math.min(max, size + delta * direction * (event.shiftKey ? 40 : 10))), fitted[peer])
        }}
      />
    </div>
  })
  return { layoutRef: setElement, gridStyle, placement, shown, overlay, tabs, handles, maximized, restore, switchPanel }
}
