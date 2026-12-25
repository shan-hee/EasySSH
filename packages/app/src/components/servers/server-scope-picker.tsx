import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Folder, Server as ServerIcon, Tag, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SearchInput } from "@/components/ui/input"
import { ListScroll } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { formatHostPort } from "@/lib/server-utils"
import type { Server } from "@/lib/server-types"

/**
 * Searchable multi-select of servers with group and tag toggles.
 * Picking a group or tag toggles its current members only; servers added later are not included.
 */
export function ServerScopePicker({
  servers,
  value,
  loading = false,
  disabled = false,
  limit = 100,
  listClassName,
  onChange,
}: {
  servers: Server[]
  value: string[]
  loading?: boolean
  disabled?: boolean
  limit?: number
  listClassName?: string
  onChange: (serverIds: string[]) => void
}) {
  const { t } = useTranslation("common")
  const [query, setQuery] = useState("")
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [limitError, setLimitError] = useState(false)

  const selected = useMemo(() => new Set(value), [value])
  const availableIds = useMemo(() => new Set(servers.map((server) => server.id)), [servers])
  const unavailable = loading ? [] : value.filter(id => !availableIds.has(id))

  const { groups, tags } = useMemo(() => {
    const groupMap = new Map<string, { label: string; ids: string[] }>()
    const tagMap = new Map<string, string[]>()

    for (const server of servers) {
      const groupKey = server.group_id || server.group
      if (groupKey) {
        const group = groupMap.get(groupKey) ?? { label: server.group || groupKey, ids: [] }
        group.ids.push(server.id)
        groupMap.set(groupKey, group)
      }
      for (const rawTag of server.tags ?? []) {
        const tag = rawTag.trim()
        if (!tag) continue
        const list = tagMap.get(tag) ?? []
        list.push(server.id)
        tagMap.set(tag, list)
      }
    }

    return {
      groups: [...groupMap].map(([key, group]) => ({ key, ...group })).sort((a, b) => a.label.localeCompare(b.label)),
      tags: [...tagMap].map(([tag, ids]) => ({ key: tag, label: tag, ids })).sort((a, b) => a.label.localeCompare(b.label)),
    }
  }, [servers])

  const filterSelected = selectedOnly && value.length > 0
  const filteredServers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return servers.filter((server) => {
      if (filterSelected && !selected.has(server.id)) return false
      if (!needle) return true
      return [
        server.name,
        server.host,
        server.username,
        server.group,
        ...(server.tags ?? []),
      ].some((text) => text?.toLowerCase().includes(needle))
    })
  }, [query, selected, filterSelected, servers])

  const apply = (ids: string[]) => {
    const unique = [...new Set(ids)]
    setLimitError(unique.length > limit)
    if (!unique.length) setSelectedOnly(false)
    if (unique.length <= limit) onChange(unique)
  }

  const toggle = (ids: string[]) => {
    const allSelected = ids.length > 0 && ids.every((serverId) => selected.has(serverId))
    apply(
      allSelected
        ? value.filter((serverId) => !ids.includes(serverId))
        : [...value, ...ids],
    )
  }

  const visibleIds = filteredServers.map((server) => server.id)
  const allVisibleSelected =
    visibleIds.length > 0 && visibleIds.every((serverId) => selected.has(serverId))

  return (
    <div className="space-y-2.5">
      {/* Inline search + quick actions bar */}
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          className="h-8 flex-1 basis-48"
          value={query}
          clearAction={{ label: t("clearSearch"), onClear: () => setQuery("") }}
          disabled={disabled}
          placeholder={t("serverPicker.search")}
          aria-label={t("serverPicker.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex flex-wrap items-center gap-1">
          {[
            { label: t("serverPicker.groups"), Icon: Folder, options: groups },
            { label: t("serverPicker.tags"), Icon: Tag, options: tags },
          ].map(({ label, Icon, options }) => !loading && options.length > 0 && (
            <DropdownMenu key={label}>
              <DropdownMenuTrigger asChild>
                <Button type="button" variant="outline" size="icon-sm" disabled={disabled} title={label} aria-label={label}>
                  <Icon className="size-3.5" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" aria-label={label} className="w-56">
                {options.map(({ key, label, ids }) => {
                  const count = ids.filter(id => selected.has(id)).length
                  return (
                    <DropdownMenuCheckboxItem
                      key={key}
                      checked={count === ids.length ? true : count > 0 ? "indeterminate" : false}
                      disabled={disabled}
                      onSelect={event => event.preventDefault()}
                      onCheckedChange={() => toggle(ids)}
                    >
                      <span className="truncate">{label}</span>
                      <span className="ml-auto text-xs tabular-nums text-muted-foreground">{count}/{ids.length}</span>
                    </DropdownMenuCheckboxItem>
                  )
                })}
              </DropdownMenuContent>
            </DropdownMenu>
          ))}
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={disabled || !value.length}
            aria-pressed={filterSelected}
            title={t("serverPicker.selectedOnly")}
            aria-label={`${t("serverPicker.selectedOnly")} · ${t("serverPicker.selectedCount", { count: value.length })}`}
            className="px-2 text-xs tabular-nums aria-pressed:bg-surface-selected"
            onClick={() => setSelectedOnly(!filterSelected)}
          >
            {t("serverPicker.selectedCount", { count: value.length })}
          </Button>
          {filteredServers.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="px-2 text-xs"
              onClick={() => toggle(visibleIds)}
            >
              {allVisibleSelected ? t("serverPicker.clearAll") : t("serverPicker.selectAll")}
            </Button>
          )}
          {value.length > 0 && !allVisibleSelected && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="px-2 text-xs text-muted-foreground"
              onClick={() => apply([])}
            >
              {t("serverPicker.clearAll")}
            </Button>
          )}
        </div>
      </div>

      {/* Inline server list */}
      <div className="rounded-lg border border-divider bg-background">
        {loading ? (
          <div className="flex items-center justify-center gap-2 py-8 text-xs text-muted-foreground">
            <Spinner className="size-3.5 text-muted-foreground" />
            <span>{t("loading")}</span>
          </div>
        ) : servers.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            {t("serverPicker.empty")}
          </p>
        ) : filteredServers.length === 0 ? (
          <p className="px-4 py-6 text-center text-xs text-muted-foreground">
            {t("serverPicker.noMatch")}
          </p>
        ) : (
          <ListScroll className={cn("max-h-52", listClassName)} contentClassName="divide-y divide-divider">
            {filteredServers.map((server) => {
              const checked = selected.has(server.id)
              return (
                <label
                  key={server.id}
                  className={cn(
                    "flex cursor-pointer items-center gap-3 px-3 py-2 text-xs transition-colors hover:bg-surface-hover",
                    checked && "bg-surface-selected/50",
                    disabled && "pointer-events-none opacity-60",
                  )}
                >
                  <Checkbox
                    checked={checked}
                    disabled={disabled}
                    onCheckedChange={() => toggle([server.id])}
                  />
                  <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-medium text-foreground">
                      {server.name || server.host}
                    </div>
                    <div className="truncate font-mono text-[11px] text-muted-foreground dark:text-detail-foreground">
                      {server.username}@{formatHostPort(server.host, server.port)}
                      {server.group ? ` · ${server.group}` : ""}
                    </div>
                  </div>
                  {server.tags && server.tags.length > 0 ? (
                    <div className="hidden max-w-[40%] gap-1 sm:flex">
                      {server.tags.slice(0, 2).map((tag) => (
                        <Badge key={tag} variant="secondary" className="h-5 min-w-0 shrink px-1.5 text-[10px] font-normal">
                          <span className="truncate">{tag}</span>
                        </Badge>
                      ))}
                    </div>
                  ) : null}
                </label>
              )
            })}
          </ListScroll>
        )}
      </div>

      {limitError ? (
        <p role="alert" className="text-xs text-destructive">
          {t("serverPicker.tooMany", { count: limit })}
        </p>
      ) : null}

      {/* Unavailable selections cannot be removed from the server list. */}
      {unavailable.length > 0 ? (
        <div className="flex flex-wrap gap-1.5" aria-label={t("serverPicker.selected")}>
          {unavailable.map((serverId) => (
            <Badge key={serverId} variant="secondary" className="max-w-full gap-1 pr-1 font-normal">
              <span className="max-w-40 truncate">{serverId}</span>
              <button
                type="button"
                disabled={disabled}
                className="rounded-sm opacity-60 hover:opacity-100"
                aria-label={t("serverPicker.remove", { name: serverId })}
                onClick={() => apply(value.filter((item) => item !== serverId))}
              >
                <X className="size-3" />
              </button>
            </Badge>
          ))}
        </div>
      ) : null}
    </div>
  )
}
