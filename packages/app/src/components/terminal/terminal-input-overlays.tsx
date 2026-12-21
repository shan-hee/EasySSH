import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type RefObject } from "react"
import type { Terminal } from "@xterm/xterm"
import { SearchAddon } from "@xterm/addon-search"
import { useTranslation } from "react-i18next"
import { ArrowDown, ArrowUp, CaseSensitive, GripVertical, Regex, X } from "lucide-react"
import { Input } from "@/components/ui/input"
import { Button } from "@/components/ui/button"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"

export function LatestOutput({ terminal }: { terminal: Terminal | null | undefined }) {
  const { t } = useTranslation("terminal")
  const [visible, setVisible] = useState(false)
  useEffect(() => {
    setVisible(false)
    if (!terminal) return
    let pending = false
    const sync = (written: boolean) => {
      const buffer = terminal.buffer.active
      const next = buffer.type === "normal" && buffer.viewportY < buffer.baseY && (written || pending)
      if (pending === next) return
      pending = next
      setVisible(next)
    }
    const write = terminal.onWriteParsed(() => sync(true))
    const scroll = terminal.onScroll(() => sync(false))
    const resize = terminal.onResize(() => sync(false))
    const buffer = terminal.buffer.onBufferChange(() => sync(false))
    return () => { write.dispose(); scroll.dispose(); resize.dispose(); buffer.dispose() }
  }, [terminal])
  if (!visible) return null
  return (
    <Button variant="ghost" size="icon-sm" aria-label={t("latestOutput")} title={t("latestOutput")}
      className="absolute bottom-3 left-1/2 z-20 -translate-x-1/2 rounded-full bg-popover text-popover-foreground shadow-lg ring-1 ring-border motion-safe:animate-in motion-safe:fade-in"
      onClick={() => { terminal?.scrollToBottom(); terminal?.focus() }}>
      <ArrowDown />
    </Button>
  )
}

export function TerminalSearch({
  terminal,
  inputRef,
  open,
  onClose,
}: {
  terminal: Terminal | null | undefined
  inputRef: RefObject<HTMLInputElement | null>
  open: boolean
  onClose: () => void
}) {
  const { t } = useTranslation("terminalSettings")
  const addonRef = useRef<SearchAddon | null>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const dragRef = useRef<{
    pointerId: number
    x: number
    y: number
    right: number
    top: number
  } | null>(null)
  const [position, setPosition] = useState({ right: 8, top: 8 })
  const clampPosition = useCallback((next: { right: number; top: number }) => {
    const panel = panelRef.current
    const parent = panel?.parentElement
    if (!panel || !parent) return next
    return {
      right: Math.min(Math.max(8, next.right), Math.max(8, parent.clientWidth - panel.offsetWidth - 8)),
      top: Math.min(Math.max(8, next.top), Math.max(8, parent.clientHeight - panel.offsetHeight - 8)),
    }
  }, [])
  useLayoutEffect(() => {
    const panel = panelRef.current
    const parent = panel?.parentElement
    if (!open || !panel || !parent) return
    const constrain = () => setPosition(current => {
      const next = clampPosition(current)
      return next.right === current.right && next.top === current.top ? current : next
    })
    constrain()
    const observer = new ResizeObserver(constrain)
    observer.observe(parent)
    observer.observe(panel)
    return () => {
      observer.disconnect()
      dragRef.current = null
    }
  }, [clampPosition, open])
  const [query, setQuery] = useState("")
  const [regex, setRegex] = useState(false)
  const [caseSensitive, setCaseSensitive] = useState(false)
  const [result, setResult] = useState({ resultIndex: -1, resultCount: 0 })
  const valid = useMemo(() => {
    if (!regex) return true
    try { new RegExp(query); return true } catch { return false }
  }, [regex, query])
  const options = useMemo(() => ({
    regex, caseSensitive,
    decorations: {
      matchBorder: "#c38b32", matchOverviewRuler: "#c38b32",
      activeMatchBorder: "#3984ff", activeMatchColorOverviewRuler: "#3984ff",
    },
  }), [regex, caseSensitive])
  const [composing, setComposing] = useState(false)
  useEffect(() => {
    if (!terminal || !open) return
    const addon = new SearchAddon()
    terminal.loadAddon(addon)
    const subscription = addon.onDidChangeResults(setResult)
    addonRef.current = addon
    inputRef.current?.focus()
    return () => {
      subscription.dispose()
      addon.clearDecorations()
      addon.dispose()
      addonRef.current = null
    }
  }, [terminal, open, inputRef])
  useEffect(() => {
    if (!open || composing) return
    if (!query || !valid) {
      addonRef.current?.clearDecorations()
      setResult({ resultIndex: -1, resultCount: 0 })
      return
    }
    addonRef.current?.findNext(query, { ...options, incremental: true })
  }, [open, composing, query, valid, options, terminal])
  const find = (previous: boolean) => {
    if (!query || !valid || composing) return
    if (previous) addonRef.current?.findPrevious(query, options)
    else addonRef.current?.findNext(query, options)
  }
  const count = result.resultCount
  const matchLabel = !query ? "" : !valid ? t("searchInvalid") : !count ? t("searchNoResults")
    : `${result.resultIndex < 0 ? "–" : result.resultIndex + 1}/${count}${count === 1000 ? "+" : ""}`
  if (!open) return null
  return (
    <div
      ref={panelRef}
      role="search"
      aria-label={t("findShortcut")}
      className="absolute z-40 flex w-[26rem] max-h-[calc(100%-1rem)] max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 overflow-y-auto rounded-xl bg-popover p-1.5 text-popover-foreground shadow-lg ring-1 ring-border motion-safe:animate-overlay-content-in"
      style={position}
      onKeyDown={(event) => {
        event.stopPropagation()
        if (event.nativeEvent.isComposing || event.keyCode === 229) return
        if (event.key === "Escape") {
          event.preventDefault()
          onClose()
          terminal?.focus()
        }
        if (event.key === "Enter" && event.target === inputRef.current) {
          event.preventDefault()
          find(event.shiftKey)
        }
      }}
    >
      <button
        type="button"
        aria-label={t("searchMove")}
        title={t("searchMove")}
        className="flex h-8 w-5 shrink-0 touch-none select-none items-center justify-center rounded cursor-grab text-muted-foreground hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring active:cursor-grabbing"
        onPointerDown={(event) => {
          if (event.button !== 0) return
          event.preventDefault()
          event.stopPropagation()
          dragRef.current = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, ...position }
          event.currentTarget.setPointerCapture(event.pointerId)
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current
          const parent = panelRef.current?.parentElement
          if (!drag || drag.pointerId !== event.pointerId || !parent) return
          const bounds = parent.getBoundingClientRect()
          if (!bounds.width || !bounds.height) return
          setPosition(clampPosition({
            right: drag.right - (event.clientX - drag.x) * parent.clientWidth / bounds.width,
            top: drag.top + (event.clientY - drag.y) * parent.clientHeight / bounds.height,
          }))
        }}
        onPointerUp={(event) => {
          if (dragRef.current?.pointerId !== event.pointerId) return
          dragRef.current = null
          event.currentTarget.releasePointerCapture(event.pointerId)
        }}
        onPointerCancel={() => { dragRef.current = null }}
        onLostPointerCapture={() => { dragRef.current = null }}
        onKeyDown={(event) => {
          const step = event.shiftKey ? 40 : 10
          const offsets: Record<string, { right: number; top: number }> = {
            ArrowLeft: { right: step, top: 0 },
            ArrowRight: { right: -step, top: 0 },
            ArrowUp: { right: 0, top: -step },
            ArrowDown: { right: 0, top: step },
          }
          const offset = offsets[event.key]
          if (!offset) return
          event.preventDefault()
          event.stopPropagation()
          setPosition(current => clampPosition({ right: current.right + offset.right, top: current.top + offset.top }))
        }}
      >
        <GripVertical className="h-4 w-4" />
      </button>
      <Input
        ref={inputRef}
        className="h-8 min-w-20 flex-1 border-transparent bg-muted text-xs shadow-none"
        aria-invalid={!valid}
        value={query}
        onCompositionStart={() => setComposing(true)}
        onCompositionEnd={() => setComposing(false)}
        onBlur={() => setComposing(false)}
        aria-label={t("searchPlaceholder")}
        placeholder={t("searchPlaceholder")}
        onChange={(event) => setQuery(event.target.value)}
      />
      <span role="status" title={matchLabel} aria-label={matchLabel} className="w-14 shrink-0 text-center text-[11px] tabular-nums text-muted-foreground">
        {query && (!valid ? "!" : count ? matchLabel : "0/0")}
      </span>
      <Button size="icon-sm" variant="ghost" className="aria-pressed:bg-surface-selected" aria-pressed={caseSensitive}
        title={t("searchCase")} aria-label={t("searchCase")} onClick={() => setCaseSensitive(value => !value)}><CaseSensitive /></Button>
      <Button size="icon-sm" variant="ghost" className="aria-pressed:bg-surface-selected" aria-pressed={regex}
        title={t("searchRegex")} aria-label={t("searchRegex")} onClick={() => setRegex(value => !value)}><Regex /></Button>
      <Button
        size="icon-sm"
        variant="ghost"
        disabled={!query || composing || !valid}
        title={t("searchPrevious")}
        aria-label={t("searchPrevious")}
        onClick={() => find(true)}
      >
        <ArrowUp className="h-4 w-4" />
      </Button>
      <Button size="icon-sm" variant="ghost" disabled={!query || composing || !valid} title={t("searchNext")} aria-label={t("searchNext")} onClick={() => find(false)}>
        <ArrowDown className="h-4 w-4" />
      </Button>
      <Button
        size="icon-sm"
        variant="ghost"
        title={t("searchClose")}
        aria-label={t("searchClose")}
        onClick={() => {
          onClose()
          terminal?.focus()
        }}
      >
        <X className="h-4 w-4" />
      </Button>
    </div>
  )
}

export function TerminalPasteConfirmation({
  target,
  text,
  onFinish,
}: {
  target: string
  text: string | null
  onFinish: (approved: boolean) => void
}) {
  const { t } = useTranslation("terminalSettings")
  return (
    <AlertDialog
      open={text !== null}
      onOpenChange={(open) => {
        if (!open) onFinish(false)
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("pasteConfirmTitle")}</AlertDialogTitle>
          <div className="break-all font-mono text-sm">{target}</div>
          <AlertDialogDescription>
            {t("pasteConfirmHelp", {
              lines: text?.split(/\r\n|\r|\n/).length ?? 0,
              chars: text?.length ?? 0,
            })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <pre className="max-h-60 overflow-auto whitespace-pre-wrap break-all rounded border bg-muted p-3 text-xs">
          {text?.slice(0, 3000)}
          {text && text.length > 3000 ? "\n…" : ""}
        </pre>
        <AlertDialogFooter>
          <AlertDialogCancel>{t("btnCancel")}</AlertDialogCancel>
          <AlertDialogAction onClick={() => onFinish(true)}>
            {t("pasteConfirmAction")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
