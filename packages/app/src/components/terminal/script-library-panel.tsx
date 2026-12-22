import { ListScroll } from "@/components/ui/scroll-area"
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import {
  ChevronDown,
  ChevronRight,
  Copy,
  FileCode2,
  Play,
  Search,
  TextCursorInput,
  X,
} from "lucide-react"
import { useTranslation } from "react-i18next"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ToolHeader, type ToolDock } from "./terminal-toolbar"
import { toast } from "@/components/ui/sonner"
import { writeClipboardText } from "@/lib/clipboard"
import { readCatalog } from "@/lib/paged-catalog"
import { queryKeys } from "@/lib/query-keys"
import type { Script } from "@/lib/script-types"
import { PageLoading } from "@/components/page-loading"
import { cn } from "@/lib/utils"

const WIDE_BREAKPOINT_PX = 544

function isMultilineScript(content: string): boolean {
  return /[\r\n]/.test(content.trimEnd())
}

function getPreviewLine(content: string): string {
  const line = content
    .split(/\r?\n/)
    .map((item) => item.trim())
    .find((item) => item.length > 0 && !item.startsWith("#!"))
  return line ?? content.trim()
}

interface ScriptActionBarProps {
  script: Script
  canExecute: boolean
  hasError: boolean
  compact?: boolean
  onApply: (script: Script, execute: boolean) => void
  onCopy: (script: Script) => void
}

function ScriptActionBar({
  script,
  canExecute,
  hasError,
  compact,
  onApply,
  onCopy,
}: ScriptActionBarProps) {
  const { t } = useTranslation("terminal")
  const multiline = isMultilineScript(script.content)
  const empty = !script.content.trim()
  const runDisabled = !canExecute || hasError || empty
  const btnClass = compact ? "h-7 px-2 text-xs" : undefined

  return (
    <div className="flex flex-wrap items-center justify-end gap-1">
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className={btnClass}
        disabled={empty}
        onClick={() => onCopy(script)}
      >
        <Copy className="size-3.5" />
        {t("scriptLibraryCopy")}
      </Button>
      <span title={multiline ? t("scriptLibraryMultilineInsertHint") : undefined}>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className={btnClass}
          disabled={runDisabled || multiline}
          onClick={() => onApply(script, false)}
        >
          <TextCursorInput className="size-3.5" />
          {t("scriptLibraryInsert")}
        </Button>
      </span>
      <Button
        type="button"
        size="sm"
        className={compact ? "h-7 px-2.5 text-xs" : undefined}
        disabled={runDisabled}
        onClick={() => onApply(script, true)}
      >
        <Play className="size-3.5" />
        {t("scriptLibraryExecute")}
      </Button>
    </div>
  )
}

interface ScriptLibraryBodyProps {
  scripts: Script[]
  isWide: boolean
  canExecute: boolean
  hasError: boolean
  selectedId: string | null
  expandedId: string | null
  onSelect: (id: string) => void
  onToggleExpand: (id: string) => void
  onApply: (script: Script, execute: boolean) => void
  onCopy: (script: Script) => void
}

const ScriptLibraryBody = memo(function ScriptLibraryBody({
  scripts,
  isWide,
  canExecute,
  hasError,
  selectedId,
  expandedId,
  onSelect,
  onToggleExpand,
  onApply,
  onCopy,
}: ScriptLibraryBodyProps) {
  const { t } = useTranslation("terminal")

  if (!isWide) {
    return (
      <ListScroll
        className="flex-1"
        contentClassName="divide-y divide-border/50 px-2 py-1"
        aria-label={t("scriptLibraryTitle")}
      >
        {scripts.map((script) => {
          const expanded = expandedId === script.id
          const previewLine = getPreviewLine(script.content)
          const runDisabled = !canExecute || hasError || !script.content.trim()

          return (
            <div key={script.id} className="py-1.5 transition-colors hover:bg-muted/30">
              <div
                role="button"
                tabIndex={0}
                aria-expanded={expanded}
                onClick={() => onToggleExpand(script.id)}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault()
                    onToggleExpand(script.id)
                  }
                }}
                className="cursor-pointer rounded px-1"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <div className="flex min-w-0 items-center gap-1">
                    {expanded ? (
                      <ChevronDown className="size-3.5 shrink-0 text-muted-foreground" />
                    ) : (
                      <ChevronRight className="size-3.5 shrink-0 text-muted-foreground/60" />
                    )}
                    <span className="truncate text-xs font-medium" title={script.name}>
                      {script.name}
                    </span>
                  </div>
                  {!expanded && (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      className="size-6 shrink-0 text-muted-foreground hover:bg-emerald-500/10 hover:text-emerald-600 dark:hover:text-emerald-400"
                      disabled={runDisabled}
                      title={t("scriptLibraryExecute")}
                      aria-label={`${t("scriptLibraryExecute")} ${script.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        onApply(script, true)
                      }}
                    >
                      <Play className="size-3.5" />
                    </Button>
                  )}
                </div>

                {!expanded && (
                  <p
                    className={cn(
                      "mt-0.5 truncate pl-4.5 text-[11px] text-muted-foreground",
                      !script.description && "font-mono text-[10px]",
                    )}
                    title={script.description || previewLine}
                  >
                    {script.description || previewLine}
                  </p>
                )}
              </div>

              {expanded && (
                <div className="mt-1.5 ml-4 mr-1 space-y-2 rounded-md bg-muted/60 p-2.5">
                  {script.description && (
                    <p className="break-words text-xs text-muted-foreground">{script.description}</p>
                  )}
                  {(script.language || script.tags.length > 0) && (
                    <div className="flex flex-wrap items-center gap-1">
                      {script.language && (
                        <span className="rounded bg-popover px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                          {script.language}
                        </span>
                      )}
                      {script.tags.map((tag) => (
                        <span
                          key={tag}
                          className="max-w-full truncate rounded bg-popover px-1.5 py-0.5 text-[10px] text-foreground/80"
                        >
                          {tag}
                        </span>
                      ))}
                    </div>
                  )}
                  <pre
                    tabIndex={0}
                    className="max-h-52 overflow-auto whitespace-pre-wrap break-all rounded bg-background/70 p-2 font-mono text-[11px] leading-relaxed"
                  >
                    <code>{script.content}</code>
                  </pre>
                  <ScriptActionBar
                    script={script}
                    canExecute={canExecute}
                    hasError={hasError}
                    compact
                    onApply={onApply}
                    onCopy={onCopy}
                  />
                </div>
              )}
            </div>
          )
        })}
      </ListScroll>
    )
  }

  const selected = (selectedId ? scripts.find((script) => script.id === selectedId) : undefined) ?? scripts[0]

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(14rem,2fr)_3fr] gap-2 p-2">
      <ListScroll contentClassName="space-y-0.5" aria-label={t("scriptLibraryTitle")}>
        {scripts.map((script) => {
          const isSelected = script.id === selected?.id
          const previewLine = getPreviewLine(script.content)
          return (
            <button
              key={script.id}
              type="button"
              aria-pressed={isSelected}
              onClick={() => onSelect(script.id)}
              className={cn(
                "block w-full rounded-md px-2.5 py-2 text-left transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
                isSelected && "bg-surface-selected",
              )}
            >
              <span className="block truncate text-xs font-medium" title={script.name}>
                {script.name}
              </span>
              <span
                className={cn(
                  "mt-0.5 block truncate text-[11px] text-muted-foreground",
                  !script.description && "font-mono text-[10px]",
                )}
              >
                {script.description || previewLine}
              </span>
            </button>
          )
        })}
      </ListScroll>

      {selected && (
        <div className="flex min-h-0 min-w-0 flex-col rounded-lg bg-muted/60">
          <ListScroll
            key={selected.id}
            className="flex-1"
            contentClassName="space-y-2 p-3 motion-safe:animate-overlay-content-in"
          >
            <div className="flex flex-wrap items-center gap-1.5">
              <h4 className="break-all text-sm font-medium">{selected.name}</h4>
              {selected.language && (
                <span className="rounded bg-popover px-1.5 py-0.5 font-mono text-[10px] uppercase text-muted-foreground">
                  {selected.language}
                </span>
              )}
            </div>
            {selected.description && (
              <p className="break-words text-xs text-muted-foreground">{selected.description}</p>
            )}
            {selected.tags.length > 0 && (
              <div className="flex flex-wrap gap-1">
                {selected.tags.map((tag) => (
                  <span
                    key={tag}
                    className="max-w-full truncate rounded bg-popover px-1.5 py-0.5 text-xs"
                  >
                    {tag}
                  </span>
                ))}
              </div>
            )}
            <pre
              tabIndex={0}
              className="whitespace-pre-wrap break-all rounded bg-background/60 p-2.5 font-mono text-xs leading-relaxed"
            >
              <code>{selected.content}</code>
            </pre>
          </ListScroll>
          <div className="shrink-0 border-t border-border/50 p-2">
            <ScriptActionBar
              script={selected}
              canExecute={canExecute}
              hasError={hasError}
              onApply={onApply}
              onCopy={onCopy}
            />
          </div>
        </div>
      )}
    </div>
  )
})

interface ScriptLibraryPanelProps {
  dock: ToolDock
  canExecute: boolean
  sessionLabel: string
  onApplyScript: (content: string, execute: boolean) => boolean
  onFocusTerminal: () => void
}

export function ScriptLibraryPanel({
  dock,
  canExecute,
  sessionLabel,
  onApplyScript,
  onFocusTerminal,
}: ScriptLibraryPanelProps) {
  const { t } = useTranslation("terminal")
  const workspace = useOptionalSshWorkspace()
  const workspaceScripts = workspace?.adapters.apiClient?.scripts
  if (!workspaceScripts) {
    throw new Error("Script library requires a scripts api adapter")
  }
  const client = workspaceScripts

  const containerRef = useRef<HTMLDivElement>(null)
  const [isWide, setIsWide] = useState(
    () => dock.position === "top" || dock.position === "bottom",
  )

  useEffect(() => {
    const node = containerRef.current
    if (!node) return
    const update = () => {
      const next = node.clientWidth >= WIDE_BREAKPOINT_PX
      setIsWide((prev) => (prev === next ? prev : next))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [dock.active])

  const [search, setSearch] = useState("")
  const [selectedTag, setSelectedTag] = useState<string | null>(null)
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)

  const scriptsQuery = useQuery({
    queryKey: [...queryKeys.scripts.all, "terminal-library", workspace?.layout ?? "web"],
    queryFn: async ({ signal }) => {
      const scripts = await readCatalog((page) => client.list({ page, limit: 100 }), signal)
      return scripts.map((script) => ({ ...script, tags: script.tags ?? [] }))
    },
    enabled: dock.active,
    staleTime: 0,
  })

  const allScripts = useMemo(() => scriptsQuery.data ?? [], [scriptsQuery.data])

  const tagOptions = useMemo(() => {
    const counts = new Map<string, number>()
    for (const script of allScripts) {
      for (const tag of script.tags) {
        const clean = tag.trim()
        if (!clean) continue
        counts.set(clean, (counts.get(clean) ?? 0) + 1)
      }
    }
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      .map(([tag, count]) => ({ tag, count }))
  }, [allScripts])

  const activeTag = selectedTag && tagOptions.some((item) => item.tag === selectedTag) ? selectedTag : null

  const scripts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase()
    const filtered = allScripts.filter((script) => {
      if (activeTag && !script.tags.includes(activeTag)) return false
      if (!query) return true
      return [script.name, script.description, script.content, script.language, ...script.tags].some(
        (value) => value?.toLocaleLowerCase().includes(query),
      )
    })
    return filtered.slice().sort((a, b) => {
      const diff = (b.executions ?? 0) - (a.executions ?? 0)
      if (diff !== 0) return diff
      return a.name.localeCompare(b.name)
    })
  }, [activeTag, allScripts, search])

  const actionRef = useRef({ canExecute, hasError: scriptsQuery.isError, onApplyScript, onFocusTerminal })
  actionRef.current = { canExecute, hasError: scriptsQuery.isError, onApplyScript, onFocusTerminal }

  const refreshScripts = async () => {
    const result = await scriptsQuery.refetch()
    if (result.isError) {
      toast.error(t("scriptLibraryLoadFailed"))
    } else {
      toast.success(t("scriptLibraryRefreshed", { count: result.data?.length ?? 0 }))
    }
  }

  const applyScript = useCallback((script: Script, execute: boolean) => {
    const ctx = actionRef.current
    if (!ctx.canExecute || ctx.hasError || !script.content.trim()) return
    if (!execute && isMultilineScript(script.content)) return
    if (!ctx.onApplyScript(script.content, execute)) return
    ctx.onFocusTerminal()
  }, [])

  const copyScript = useCallback(
    (script: Script) => {
      if (!script.content.trim()) return
      void writeClipboardText(script.content)
        .then(() => toast.success(t("scriptLibraryCopied")))
        .catch(() => toast.error(t("scriptLibraryCopyFailed")))
    },
    [t],
  )

  const handleToggleExpand = useCallback((id: string) => {
    setExpandedId((prev) => (prev === id ? null : id))
  }, [])

  return (
    <div ref={containerRef} className="flex min-h-0 flex-1 flex-col">
      <ToolHeader
        title={t("scriptLibraryTitle")}
        target={sessionLabel}
        refreshing={scriptsQuery.isFetching}
        refresh={refreshScripts}
        dock={dock}
      />

      {!canExecute && (
        <div className="shrink-0 border-b bg-muted/40 px-3 py-1.5 text-[11px] text-muted-foreground">
          {t("scriptLibraryDisconnected")}
        </div>
      )}

      {scriptsQuery.isError && (
        <div role="alert" className="flex shrink-0 items-center justify-center gap-2 border-b p-2 text-xs">
          <p className="text-destructive">{t("scriptLibraryLoadFailed")}</p>
          <Button
            variant="outline"
            size="sm"
            className="h-6 text-xs"
            disabled={scriptsQuery.isFetching}
            onClick={() => void refreshScripts()}
          >
            {t("common:retry")}
          </Button>
        </div>
      )}

      {scriptsQuery.isPending ? (
        <PageLoading className="min-h-0 py-8" />
      ) : !scriptsQuery.data ? null : allScripts.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 p-8 text-center text-muted-foreground">
          <FileCode2 className="size-7 opacity-40" />
          <p className="text-xs">{t("scriptLibraryEmpty")}</p>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col">
          {/* Compact search + optional tag filter */}
          <div className="shrink-0 space-y-1.5 border-b px-2 pb-2 pt-0.5">
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2 size-3.5 -translate-y-1/2 text-muted-foreground" />
              <Input
                type="text"
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value)
                  setSelectedId(null)
                }}
                placeholder={t("scriptLibrarySearch")}
                aria-label={t("scriptLibrarySearch")}
                className="h-7 pl-7 pr-7 text-xs md:text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => {
                    setSearch("")
                    setSelectedId(null)
                  }}
                  aria-label={t("scriptLibraryClearSearch")}
                  className="absolute top-1/2 right-1.5 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              )}
            </div>

            {tagOptions.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto pb-0.5 [scrollbar-width:none]">
                <button
                  type="button"
                  aria-pressed={activeTag === null}
                  onClick={() => setSelectedTag(null)}
                  className={cn(
                    "shrink-0 rounded-md px-2 py-0.5 text-[11px] transition-colors",
                    activeTag === null
                      ? "bg-muted font-medium text-foreground"
                      : "text-muted-foreground hover:bg-muted/50 hover:text-foreground",
                  )}
                >
                  {t("scriptLibraryAllTags")}
                </button>
                {tagOptions.map(({ tag, count }) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={activeTag === tag}
                    onClick={() => setSelectedTag(activeTag === tag ? null : tag)}
                    className={cn(
                      "shrink-0 rounded-md px-2 py-0.5 text-[11px] tabular-nums transition-colors",
                      activeTag === tag
                        ? "bg-primary/15 font-medium text-primary"
                        : "bg-muted/40 text-muted-foreground hover:bg-muted hover:text-foreground",
                    )}
                  >
                    {tag} <span className="opacity-70">{count}</span>
                  </button>
                ))}
              </div>
            )}
          </div>

          {scripts.length === 0 ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-1.5 p-8 text-center text-xs text-muted-foreground">
              <span>{t("scriptLibraryNoResults")}</span>
              {(search || activeTag) && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-6 text-xs"
                  onClick={() => {
                    setSearch("")
                    setSelectedTag(null)
                  }}
                >
                  {t("scriptLibraryResetFilters")}
                </Button>
              )}
            </div>
          ) : (
            <ScriptLibraryBody
              scripts={scripts}
              isWide={isWide}
              canExecute={canExecute}
              hasError={scriptsQuery.isError}
              selectedId={selectedId}
              expandedId={expandedId}
              onSelect={setSelectedId}
              onToggleExpand={handleToggleExpand}
              onApply={applyScript}
              onCopy={copyScript}
            />
          )}
        </div>
      )}
    </div>
  )
}
