import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { AlertCircle, Check, Database, Loader2, RefreshCw } from "lucide-react"

import { SettingsLoading } from "@/components/settings/settings-loading"
import { SettingsSection } from "@/components/settings/settings-section"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { toast } from "@/components/ui/sonner"
import type { LocalDataConfigUpdate, LocalDataItem, LocalDataOverview, LocalDataSchedule } from "@/lib/api/settings"
import { getErrorMessage } from "@/lib/error-utils"
import { cn } from "@/lib/utils"

export interface LocalDataAdapter {
  load(): Promise<LocalDataOverview>
  update(id: string, patch: LocalDataConfigUpdate): Promise<LocalDataItem>
  syncOne(id: string): Promise<LocalDataItem>
  syncAll(): Promise<LocalDataOverview>
  onSynced?: (ids: string[]) => void
}

const localDataQueryKey = ["settings", "local-data"] as const
const scheduleOptions: readonly LocalDataSchedule[] = ["daily", "weekly", "monthly"]

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—"
  const units = ["B", "KB", "MB", "GB"]
  let value = bytes
  let idx = 0
  while (value >= 1024 && idx < units.length - 1) {
    value /= 1024
    idx += 1
  }
  return `${value >= 10 || idx === 0 ? value.toFixed(0) : value.toFixed(1)} ${units[idx]}`
}

function formatDateTime(value: string | undefined, locale: string): string {
  if (!value) return "—"
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) return "—"
  return new Date(ms).toLocaleString(locale)
}

function DatasetRow({
  item,
  busy,
  syncing,
  onUpdate,
  onSync,
}: {
  item: LocalDataItem
  busy: boolean
  syncing: boolean
  onUpdate: (id: string, patch: LocalDataConfigUpdate) => Promise<void>
  onSync: (id: string) => Promise<void>
}) {
  const { t, i18n } = useTranslation("settingsLocalData")
  const [urlDraft, setUrlDraft] = useState(item.source_url ?? "")
  const [prevSourceUrl, setPrevSourceUrl] = useState(item.source_url ?? "")
  if ((item.source_url ?? "") !== prevSourceUrl) {
    setPrevSourceUrl(item.source_url ?? "")
    setUrlDraft(item.source_url ?? "")
  }
  const urlDirty = urlDraft.trim() !== (item.source_url ?? "")

  const titleKey = `dataset_${item.id}_title`
  const descKey = `dataset_${item.id}_description`
  const title = i18n.exists(`settingsLocalData:${titleKey}`) ? t(titleKey) : item.id
  const description = i18n.exists(`settingsLocalData:${descKey}`) ? t(descKey) : ""

  const statusTone = {
    ready: "bg-positive/10 text-positive-ink",
    missing: "bg-muted text-muted-foreground",
    syncing: "bg-primary/10 text-primary",
    error: "bg-negative/10 text-negative",
  }[item.status]

  const isRunning = syncing || item.status === "syncing"

  return (
    <li className="space-y-4 py-5 first:pt-1 last:pb-1">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-medium text-foreground">{title}</h3>
            <span className={cn("inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium", statusTone)}>
              {t(`status_${item.status}`)}
            </span>
          </div>
          {description && <p className="text-xs text-muted-foreground">{description}</p>}
        </div>
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={busy || isRunning}
          onClick={() => void onSync(item.id)}
        >
          {isRunning ? <Loader2 className="size-3.5 animate-spin" /> : <RefreshCw className="size-3.5" />}
          {isRunning ? t("syncingButton") : t("syncNowButton")}
        </Button>
      </div>

      <dl className="grid gap-x-6 gap-y-2 text-xs @lg/localdata:grid-cols-2 @3xl/localdata:grid-cols-4">
        <div className="min-w-0">
          <dt className="text-muted-foreground">{t("metaVersion")}</dt>
          <dd className="mt-0.5 truncate font-mono text-foreground" title={item.version || undefined}>
            {item.version || "—"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">{t("metaSize")}</dt>
          <dd className="mt-0.5 tabular-nums text-foreground">
            {item.size_bytes > 0
              ? formatBytes(item.size_bytes)
              : item.items_updated > 0
                ? t("itemsUpdated", { count: item.items_updated })
                : "—"}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">{t("metaLastSynced")}</dt>
          <dd className="mt-0.5 tabular-nums text-foreground">
            {formatDateTime(item.last_synced_at, i18n.language)}
          </dd>
        </div>
        <div className="min-w-0">
          <dt className="text-muted-foreground">{t("metaNextSync")}</dt>
          <dd className="mt-0.5 tabular-nums text-foreground">
            {item.auto_update ? formatDateTime(item.next_sync_at, i18n.language) : t("autoDisabled")}
          </dd>
        </div>
      </dl>

      {item.last_error && (
        <div role="alert" className="flex items-start gap-2 rounded-md bg-negative/5 px-3 py-2 text-xs text-negative">
          <AlertCircle className="mt-0.5 size-3.5 shrink-0" aria-hidden="true" />
          <div className="min-w-0 space-y-0.5">
            <p className="break-words">{item.last_error}</p>
            <p className="text-muted-foreground">{t("fallbackHint")}</p>
          </div>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-4">
        <div className="flex items-center gap-2.5">
          <Switch
            id={`local-data-auto-${item.id}`}
            checked={item.auto_update}
            disabled={busy || isRunning}
            onCheckedChange={(checked) => void onUpdate(item.id, { auto_update: checked })}
          />
          <Label htmlFor={`local-data-auto-${item.id}`} className="cursor-pointer text-xs font-normal">
            {t("autoUpdateLabel")}
          </Label>
        </div>

        <div className="flex items-center gap-2">
          <Label htmlFor={`local-data-schedule-${item.id}`} className="text-xs font-normal text-muted-foreground">
            {t("scheduleLabel")}
          </Label>
          <Select
            value={item.schedule}
            disabled={busy || isRunning || !item.auto_update}
            onValueChange={(value) => void onUpdate(item.id, { schedule: value as LocalDataSchedule })}
          >
            <SelectTrigger id={`local-data-schedule-${item.id}`} size="sm" className="w-28 text-xs">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {scheduleOptions.map((option) => (
                <SelectItem key={option} value={option}>
                  {t(`schedule_${option}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {item.supports_custom_url && (
        <div className="grid max-w-2xl gap-1.5">
          <Label htmlFor={`local-data-url-${item.id}`} className="text-xs font-normal text-muted-foreground">
            {t("sourceUrlLabel")}
          </Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              id={`local-data-url-${item.id}`}
              type="url"
              className="h-8 min-w-0 flex-1 font-mono text-xs md:text-xs"
              value={urlDraft}
              placeholder={item.default_source_url || t("sourceUrlPlaceholder")}
              disabled={busy || isRunning}
              onChange={(event) => setUrlDraft(event.target.value)}
            />
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={busy || isRunning || !urlDirty}
              onClick={() => void onUpdate(item.id, { source_url: urlDraft.trim() })}
            >
              <Check className="size-3.5" />
              {t("saveSourceButton")}
            </Button>
            {item.source_url && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={busy || isRunning}
                onClick={() => {
                  setUrlDraft("")
                  void onUpdate(item.id, { source_url: "" })
                }}
              >
                {t("resetSourceButton")}
              </Button>
            )}
          </div>
          <p className="text-[11px] text-muted-foreground">{t("sourceUrlHint")}</p>
        </div>
      )}
    </li>
  )
}

export function LocalDataPanel({ adapter }: { adapter: LocalDataAdapter }) {
  const { t } = useTranslation("settingsLocalData")
  const { t: common } = useTranslation("common")
  const queryClient = useQueryClient()
  const [savingId, setSavingId] = useState<string | null>(null)
  const [syncingId, setSyncingId] = useState<string | null>(null)
  const [syncingAll, setSyncingAll] = useState(false)

  const query = useQuery({
    queryKey: localDataQueryKey,
    queryFn: () => adapter.load(),
    refetchOnMount: "always",
  })

  if (query.isError) {
    return (
      <div role="alert" className="space-y-2">
        <p className="break-words text-sm text-negative">{getErrorMessage(query.error, t("loadFailed"))}</p>
        <Button size="sm" variant="outline" disabled={query.isFetching} onClick={() => void query.refetch()}>
          {common("retry")}
        </Button>
      </div>
    )
  }
  if (!query.isFetchedAfterMount || !query.data) {
    return <SettingsLoading />
  }

  const items = query.data.items

  const handleUpdate = async (id: string, patch: LocalDataConfigUpdate) => {
    try {
      setSavingId(id)
      const updated = await adapter.update(id, patch)
      queryClient.setQueryData<LocalDataOverview>(localDataQueryKey, prev => (
        prev ? { items: prev.items.map(entry => (entry.id === id ? updated : entry)) } : { items: [updated] }
      ))
      toast.success(t("saved"))
    } catch (error) {
      toast.error(getErrorMessage(error, t("saveFailed")))
    } finally {
      setSavingId(null)
    }
  }

  const handleSyncOne = async (id: string) => {
    try {
      setSyncingId(id)
      const updated = await adapter.syncOne(id)
      queryClient.setQueryData<LocalDataOverview>(localDataQueryKey, prev => (
        prev ? { items: prev.items.map(entry => (entry.id === id ? updated : entry)) } : { items: [updated] }
      ))
      adapter.onSynced?.([id])
      await queryClient.invalidateQueries({ predicate: cached => cached.queryKey[0] !== "settings" })
      toast.success(t("syncOneSuccess"))
    } catch (error) {
      await query.refetch()
      toast.error(getErrorMessage(error, t("syncFailed")))
    } finally {
      setSyncingId(null)
    }
  }

  const handleSyncAll = async () => {
    try {
      setSyncingAll(true)
      const overview = await adapter.syncAll()
      queryClient.setQueryData(localDataQueryKey, overview)
      adapter.onSynced?.(overview.items.map(entry => entry.id))
      await queryClient.invalidateQueries({ predicate: cached => cached.queryKey[0] !== "settings" })
      toast.success(t("syncAllSuccess"))
    } catch (error) {
      await query.refetch()
      toast.error(getErrorMessage(error, t("syncFailed")))
    } finally {
      setSyncingAll(false)
    }
  }

  const globalBusy = syncingAll || savingId !== null || syncingId !== null

  return (
    <div className="@container/localdata space-y-6">
      <SettingsSection
        title={t("title")}
        description={t("description")}
        actions={
          <Button type="button" size="sm" variant="outline" disabled={globalBusy} onClick={() => void handleSyncAll()}>
            {syncingAll ? <Loader2 className="size-3.5 animate-spin" /> : <Database className="size-3.5" />}
            {syncingAll ? t("syncingAllButton") : t("syncAllButton")}
          </Button>
        }
      >
        <ul className="divide-y divide-divider">
          {items.map((item) => (
            <DatasetRow
              key={item.id}
              item={item}
              busy={syncingAll || savingId === item.id || (syncingId !== null && syncingId !== item.id)}
              syncing={syncingAll || syncingId === item.id}
              onUpdate={handleUpdate}
              onSync={handleSyncOne}
            />
          ))}
        </ul>
      </SettingsSection>
    </div>
  )
}
