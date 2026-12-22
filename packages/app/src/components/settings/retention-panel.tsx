import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import {
  Activity,
  Bot,
  Eraser,
  FileCode2,
  ListChecks,
  Loader2,
  RotateCcw,
  Server,
  Trash2,
  X,
} from "lucide-react"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { RollingNumber } from "@/components/motion/rolling-number"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { SettingsLoading } from "@/components/settings/settings-loading"
import { SettingsSection } from "@/components/settings/settings-section"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RefreshButton } from "@/components/ui/refresh-button"
import { ListScroll } from "@/components/ui/scroll-area"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { toast } from "@/components/ui/sonner"
import { getErrorMessage } from "@/lib/error-utils"
import { cn } from "@/lib/utils"

// Days a category is kept; 0 keeps it forever. Mirrors shared/retention.
export const retentionChoices = [7, 14, 30, 60, 90, 180, 365, 0] as const
export type RetentionDays = (typeof retentionChoices)[number]

export interface RetentionConfig {
  task_retention_days: RetentionDays
  log_retention_days: RetentionDays
  deleted_retention_days: RetentionDays
}

export type RecycleBinKind = "server" | "script" | "ai_session"

export interface RecycleBinEntry {
  id: string
  kind: RecycleBinKind
  resource_id: string
  name: string
  removed_at: string
}

export interface RetentionRunResult {
  deleted_tasks: number
  deleted_logs: number
  deleted_entries: number
}

// Each host keeps its own policy: the server in system settings, the desktop
// in its local preferences.
export interface RetentionAdapter {
  load(): Promise<RetentionConfig>
  save(config: RetentionConfig): Promise<void>
  run(): Promise<RetentionRunResult>
  listDeleted(): Promise<RecycleBinEntry[]>
  restoreDeleted(id: string): Promise<void>
  discardDeleted(id: string): Promise<void>
  emptyRecycleBin?(): Promise<void>
}

const retentionQueryKey = ["settings", "retention"] as const
const recycleQueryKey = ["settings", "recycle-bin"] as const
const RECYCLE_KINDS: readonly RecycleBinKind[] = ["server", "script", "ai_session"]

function kindIcon(kind: RecycleBinKind) {
  if (kind === "server") return Server
  if (kind === "script") return FileCode2
  return Bot
}

function remainingRetentionDays(removedAt: string, retentionDays: RetentionDays): number | null {
  if (retentionDays === 0) return null
  const removedMs = Date.parse(removedAt)
  if (!Number.isFinite(removedMs)) return null
  const expiresMs = removedMs + retentionDays * 86_400_000
  return Math.max(0, Math.ceil((expiresMs - Date.now()) / 86_400_000))
}

export function RetentionPanel({
  adapter,
  extraActions,
}: {
  adapter: RetentionAdapter
  extraActions?: ReactNode
}) {
  const { t } = useTranslation("settingsRetention")
  const { t: common } = useTranslation("common")
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()

  const query = useQuery({
    queryKey: retentionQueryKey,
    queryFn: () => adapter.load(),
    refetchOnMount: "always",
  })
  const deleted = useQuery({
    queryKey: recycleQueryKey,
    queryFn: () => adapter.listDeleted(),
    // Deletions happen outside settings; refresh on every visit, even while cached data is fresh.
    refetchOnMount: "always",
  })

  const [saving, setSaving] = useState(false)
  const [running, setRunning] = useState(false)
  const [emptying, setEmptying] = useState(false)
  const [pendingEntry, setPendingEntry] = useState<string | null>(null)
  const [lastRunMessage, setLastRunMessage] = useState<string | null>(null)
  const [search, setSearch] = useState("")
  const [kindFilter, setKindFilter] = useState<"all" | RecycleBinKind>("all")
  const searchInputRef = useRef<HTMLInputElement>(null)

  const entries = deleted.data ?? []

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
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
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  const kindCounts = useMemo(() => {
    const counts: Record<RecycleBinKind, number> = { server: 0, script: 0, ai_session: 0 }
    for (const entry of entries) {
      if (entry.kind in counts) counts[entry.kind] += 1
    }
    return counts
  }, [entries])

  const filteredEntries = useMemo(() => {
    const needle = search.trim().toLowerCase()
    return entries.filter((entry) => {
      if (kindFilter !== "all" && entry.kind !== kindFilter) return false
      if (!needle) return true
      return [entry.name, entry.resource_id, t(`kind_${entry.kind}`)].some((value) =>
        value?.toLowerCase().includes(needle),
      )
    })
  }, [entries, kindFilter, search, t])

  if (query.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="break-words text-sm text-negative">{getErrorMessage(query.error, t("loadFailed"))}</p>
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>{common("retry")}</Button>
      </div>
    )
  }
  if (!query.isFetchedAfterMount || !query.data) {
    return <SettingsLoading />
  }

  const config = query.data
  const busy = saving || running || emptying || pendingEntry !== null

  const formatPeriod = (days: RetentionDays) => (days === 0 ? t("forever") : t("days", { count: days }))

  const change = async (field: keyof RetentionConfig, value: string) => {
    const next = { ...config, [field]: Number(value) as RetentionDays }
    try {
      setSaving(true)
      await adapter.save(next)
      queryClient.setQueryData(retentionQueryKey, next)
      toast.success(t("saved"))
    } catch (error) {
      toast.error(getErrorMessage(error, t("saveFailed")))
    } finally {
      setSaving(false)
    }
  }

  const run = async () => {
    if (!await confirm({
      title: t("runTitle"),
      description: t("runDescription"),
      variant: "destructive",
      confirmText: t("runButton"),
    })) return
    try {
      setRunning(true)
      const result = await adapter.run()
      if (result.deleted_tasks === 0 && result.deleted_logs === 0 && result.deleted_entries === 0) {
        const message = t("runNothing")
        setLastRunMessage(message)
        toast.info(message)
      } else {
        const message = t("runSuccess", {
          tasks: result.deleted_tasks,
          logs: result.deleted_logs,
          entries: result.deleted_entries,
        })
        setLastRunMessage(message)
        toast.success(message)
        // Lists of the removed records may be on screen elsewhere.
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: recycleQueryKey }),
          queryClient.invalidateQueries({ predicate: (cached) => cached.queryKey[0] !== "settings" }),
        ])
      }
    } catch (error) {
      toast.error(getErrorMessage(error, t("runFailed")))
    } finally {
      setRunning(false)
    }
  }

  const actOnEntry = async (entry: RecycleBinEntry, action: "restore" | "discard") => {
    if (action === "discard" && !await confirm({
      title: t("discardButton"),
      description: t("permanentWarning", { name: entry.name || entry.resource_id }),
      variant: "destructive",
      confirmText: t("discardButton"),
    })) return
    try {
      setPendingEntry(entry.id)
      if (action === "restore") {
        await adapter.restoreDeleted(entry.id)
        toast.success(t("restoreSuccess", { name: entry.name }))
      } else {
        await adapter.discardDeleted(entry.id)
        toast.success(t("discardSuccess", { name: entry.name }))
      }
      // A restored record belongs to lists outside this panel.
      await queryClient.invalidateQueries()
    } catch (error) {
      toast.error(getErrorMessage(error, t(action === "restore" ? "restoreFailed" : "discardFailed")))
    } finally {
      setPendingEntry(null)
    }
  }

  const emptyRecycleBin = async () => {
    if (!entries.length) return
    if (!await confirm({
      title: t("emptyRecycleTitle", { count: entries.length }),
      description: t("emptyRecycleDescription"),
      variant: "destructive",
      confirmText: t("emptyRecycleButton"),
    })) return

    setEmptying(true)
    try {
      if (adapter.emptyRecycleBin) {
        await adapter.emptyRecycleBin()
        toast.success(t("emptyRecycleSuccess", { count: entries.length }))
      } else {
        let removed = 0
        let failed = 0
        for (const entry of entries) {
          try {
            await adapter.discardDeleted(entry.id)
            removed += 1
          } catch {
            failed += 1
          }
        }
        if (failed === 0) {
          toast.success(t("emptyRecycleSuccess", { count: removed }))
        } else if (removed > 0) {
          toast.warning(t("emptyRecyclePartial", { removed, failed }))
        } else {
          toast.error(t("emptyRecycleFailed"))
        }
      }
      await queryClient.invalidateQueries({ queryKey: recycleQueryKey })
    } catch (error) {
      toast.error(getErrorMessage(error, t("emptyRecycleFailed")))
    } finally {
      setEmptying(false)
    }
  }

  const fields = [
    {
      field: "task_retention_days",
      icon: ListChecks,
      label: t("taskLabel"),
      description: t("taskDescription"),
    },
    {
      field: "log_retention_days",
      icon: Activity,
      label: t("logLabel"),
      description: t("logDescription"),
    },
    {
      field: "deleted_retention_days",
      icon: Trash2,
      label: t("deletedLabel"),
      description: t("deletedDescription"),
    },
  ] as const

  return (
    <div className="@container/retention space-y-8">
      {confirmDialog}

      {/* Top overview summary & quick cleanup actions */}
      <section className="flex flex-wrap items-center justify-between gap-4 border-b border-divider pb-5">
        <dl className="grid min-w-0 flex-1 grid-cols-3 gap-x-6 gap-y-2 sm:max-w-xl">
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t("taskLabel")}</dt>
            <dd className="mt-1 truncate text-base font-semibold tabular-nums">
              {formatPeriod(config.task_retention_days)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t("logLabel")}</dt>
            <dd className="mt-1 truncate text-base font-semibold tabular-nums">
              {formatPeriod(config.log_retention_days)}
            </dd>
          </div>
          <div className="min-w-0">
            <dt className="text-xs text-muted-foreground">{t("recycleTitle")}</dt>
            <dd className="mt-1 flex items-baseline gap-1.5 text-base font-semibold tabular-nums">
              <RollingNumber value={entries.length} />
              <span className="text-xs font-normal text-muted-foreground">
                · {formatPeriod(config.deleted_retention_days)}
              </span>
            </dd>
          </div>
        </dl>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {extraActions}
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="text-destructive hover:text-destructive"
            disabled={busy}
            onClick={() => void run()}
          >
            {running ? <Loader2 className="size-4 animate-spin" /> : <Eraser className="size-4" />}
            {running ? t("running") : t("runButton")}
          </Button>
        </div>

        {lastRunMessage ? (
          <div
            role="status"
            className="flex w-full items-center justify-between gap-3 rounded-md bg-muted/45 px-3 py-2 text-xs text-foreground"
          >
            <span>{lastRunMessage}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="size-6 shrink-0 text-muted-foreground"
              aria-label={t("lastRunDismiss")}
              title={t("lastRunDismiss")}
              onClick={() => setLastRunMessage(null)}
            >
              <X className="size-3.5" />
            </Button>
          </div>
        ) : null}
      </section>

      {/* Retention policies */}
      <SettingsSection title={t("title")} description={t("description")}>
        <div className="grid gap-5 @2xl/retention:grid-cols-3">
          {fields.map(({ field, icon: Icon, label, description }) => (
            <div key={field} className="grid content-start gap-2">
              <Label htmlFor={`retention-${field}`} className="flex items-center gap-1.5">
                <Icon className="size-3.5 text-muted-foreground" aria-hidden="true" />
                <span>{label}</span>
              </Label>
              <Select
                value={String(config[field])}
                disabled={busy}
                onValueChange={(value) => void change(field, value)}
              >
                <SelectTrigger id={`retention-${field}`} className="w-full">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {retentionChoices.map((days) => (
                    <SelectItem key={days} value={String(days)}>
                      {formatPeriod(days)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs leading-5 text-muted-foreground">{description}</p>
            </div>
          ))}
        </div>
      </SettingsSection>

      {/* Recycle bin */}
      <SettingsSection
        title={t("recycleTitle")}
        description={t("recycleDescription")}
        actions={
          <div className="flex items-center gap-1.5">
            {entries.length > 0 ? (
              <Badge variant="secondary" className="h-6 font-normal tabular-nums">
                {t("recycleCountBadge", { count: entries.length })}
              </Badge>
            ) : null}
            <RefreshButton
              label={t("refresh")}
              disabled={deleted.isFetching || busy}
              onRefresh={() => deleted.refetch({ cancelRefetch: false })}
            />
            {entries.length > 0 ? (
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-8 text-destructive hover:text-destructive"
                disabled={busy}
                onClick={() => void emptyRecycleBin()}
              >
                {emptying ? <Loader2 className="size-3.5 animate-spin" /> : <Trash2 className="size-3.5" />}
                {t("emptyRecycleButton")}
              </Button>
            ) : null}
          </div>
        }
      >
        {deleted.isError ? (
          <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-negative">
            <span className="break-words">{getErrorMessage(deleted.error, t("recycleLoadFailed"))}</span>
            <Button size="sm" variant="outline" disabled={deleted.isFetching} onClick={() => void deleted.refetch()}>
              {common("retry")}
            </Button>
          </div>
        ) : deleted.isPending && !deleted.data ? (
          <p className="py-8 text-center text-sm text-muted-foreground">{t("recycleLoading")}</p>
        ) : entries.length === 0 ? (
          <div className="flex flex-col items-center gap-2 rounded-lg bg-muted/25 px-6 py-10 text-center">
            <Trash2 className="size-5 text-muted-foreground" aria-hidden="true" />
            <p className="text-sm text-muted-foreground">{t("recycleEmpty")}</p>
          </div>
        ) : (
          <div className="space-y-3">
            {/* Search & category filter toolbar */}
            <div className="flex flex-wrap items-center gap-2">
              <SearchInput
                ref={searchInputRef}
                className="h-8 flex-1 basis-52 sm:max-w-xs"
                value={search}
                placeholder={t("recycleSearchPlaceholder")}
                aria-label={t("recycleSearchPlaceholder")}
                onChange={(event) => setSearch(event.target.value)}
              />
              <div className="flex flex-wrap items-center gap-1" role="group">
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-pressed={kindFilter === "all"}
                  className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
                  onClick={() => setKindFilter("all")}
                >
                  {t("recycleAllKinds")} · {entries.length}
                </Button>
                {RECYCLE_KINDS.filter((kind) => kindCounts[kind] > 0).map((kind) => (
                  <Button
                    key={kind}
                    type="button"
                    size="sm"
                    variant="ghost"
                    aria-pressed={kindFilter === kind}
                    className="h-8 px-2.5 text-xs text-muted-foreground aria-pressed:bg-surface-selected aria-pressed:font-semibold aria-pressed:text-foreground"
                    onClick={() => setKindFilter(kind)}
                  >
                    {t(`kind_${kind}`)} · {kindCounts[kind]}
                  </Button>
                ))}
              </div>
            </div>

            {filteredEntries.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-2 py-8 text-sm text-muted-foreground">
                <span>{t("recycleNoMatch")}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    setSearch("")
                    setKindFilter("all")
                  }}
                >
                  {t("recycleClearFilters")}
                </Button>
              </div>
            ) : (
              <ListScroll className="max-h-96" contentClassName="divide-y divide-divider">
                {filteredEntries.map((entry) => {
                  const Icon = kindIcon(entry.kind)
                  const daysLeft = remainingRetentionDays(entry.removed_at, config.deleted_retention_days)
                  const expiringSoon = daysLeft !== null && daysLeft <= 3
                  return (
                    <div
                      key={entry.id}
                      className="flex flex-wrap items-center justify-between gap-3 py-2.5 transition-colors hover:bg-surface-hover/60"
                    >
                      <div className="flex min-w-0 flex-1 items-start gap-2.5">
                        <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="min-w-0 break-all text-sm font-medium text-foreground">
                              {entry.name || entry.resource_id}
                            </p>
                            <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
                              {t(`kind_${entry.kind}`)}
                            </Badge>
                          </div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                            <LogTimestamp value={entry.removed_at} inline />
                            <span>·</span>
                            <span className={cn(expiringSoon && "text-caution")}>
                              {daysLeft === null
                                ? t("expiresNever")
                                : daysLeft === 0
                                  ? t("expiresSoon")
                                  : t("expiresInDays", { count: daysLeft })}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          className="h-8"
                          disabled={busy}
                          onClick={() => void actOnEntry(entry, "restore")}
                        >
                          {pendingEntry === entry.id ? (
                            <Loader2 className="size-3.5 animate-spin" />
                          ) : (
                            <RotateCcw className="size-3.5" />
                          )}
                          {t("restoreButton")}
                        </Button>
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          className="h-8 text-destructive hover:text-destructive"
                          disabled={busy}
                          onClick={() => void actOnEntry(entry, "discard")}
                        >
                          <Trash2 className="size-3.5" />
                          {t("discardButton")}
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </ListScroll>
            )}
          </div>
        )}
      </SettingsSection>
    </div>
  )
}
