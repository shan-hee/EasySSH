import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import { Check, Folder, Minus, Server as ServerIcon, Tag, X } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { SearchInput } from "@/components/ui/input"
import { ListScroll } from "@/components/ui/scroll-area"
import { Spinner } from "@/components/ui/spinner"
import { cn } from "@/lib/utils"
import { formatHostPort } from "@/lib/server-utils"
import type { Server } from "@/lib/server-types"

/**
 * Inline searchable multi-select of servers with one-click group and tag toggles.
 * Picking a group or tag toggles its current members only; servers added later are not included.
 */
export function ServerScopePicker({
  servers,
  value,
  loading = false,
  disabled = false,
  limit = 100,
  onChange,
}: {
  servers: Server[]
  value: string[]
  loading?: boolean
  disabled?: boolean
  limit?: number
  onChange: (serverIds: string[]) => void
}) {
  const { t } = useTranslation("common")
  const [query, setQuery] = useState("")
  const [selectedOnly, setSelectedOnly] = useState(false)
  const [limitError, setLimitError] = useState(false)

  const selected = useMemo(() => new Set(value), [value])
  const byId = useMemo(() => new Map(servers.map((server) => [server.id, server])), [servers])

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
      groups: [...groupMap.entries()].sort((a, b) => a[1].label.localeCompare(b[1].label)),
      tags: [...tagMap.entries()].sort((a, b) => a[0].localeCompare(b[0])),
    }
  }, [servers])

  const filteredServers = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return servers.filter((server) => {
      if (selectedOnly && !selected.has(server.id)) return false
      if (!needle) return true
      return [
        server.name,
        server.host,
        server.username,
        server.group,
        ...(server.tags ?? []),
      ].some((text) => text?.toLowerCase().includes(needle))
    })
  }, [query, selected, selectedOnly, servers])

  const apply = (ids: string[]) => {
    const unique = [...new Set(ids)]
    setLimitError(unique.length > limit)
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

  const serverName = (serverId: string) => {
    const server = byId.get(serverId)
    return server?.name || server?.host || serverId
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
          disabled={disabled}
          placeholder={t("serverPicker.search")}
          aria-label={t("serverPicker.search")}
          onChange={(event) => setQuery(event.target.value)}
        />
        <div className="flex shrink-0 items-center gap-1.5 text-xs">
          <span className="tabular-nums text-muted-foreground">
            {t("serverPicker.selectedCount", { count: value.length })}
          </span>
          {value.length > 0 ? (
            <Button
              type="button"
              variant={selectedOnly ? "secondary" : "ghost"}
              size="sm"
              disabled={disabled}
              aria-pressed={selectedOnly}
              className="h-7 px-2 text-xs"
              onClick={() => setSelectedOnly((prev) => !prev)}
            >
              {t("serverPicker.selectedOnly")}
            </Button>
          ) : null}
          {filteredServers.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="h-7 px-2 text-xs"
              onClick={() => toggle(visibleIds)}
            >
              {allVisibleSelected ? t("serverPicker.clearAll") : t("serverPicker.selectAll")}
            </Button>
          ) : null}
          {value.length > 0 && !allVisibleSelected ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={disabled}
              className="h-7 px-2 text-xs text-muted-foreground"
              onClick={() => {
                setSelectedOnly(false)
                apply([])
              }}
            >
              {t("serverPicker.clearAll")}
            </Button>
          ) : null}
        </div>
      </div>

      {/* Quick group & tag toggles */}
      {(groups.length > 0 || tags.length > 0) && !loading ? (
        <div className="space-y-2">
          {groups.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("serverPicker.groups")}>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Folder className="size-3" aria-hidden="true" />
              </span>
              {groups.map(([key, group]) => {
                const count = group.ids.filter((serverId) => selected.has(serverId)).length
                const state = count === group.ids.length ? "all" : count > 0 ? "some" : "none"
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={disabled}
                    aria-pressed={state === "all"}
                    onClick={() => toggle(group.ids)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-colors",
                      state === "all"
                        ? "border-primary bg-primary text-primary-foreground"
                        : state === "some"
                          ? "border-primary/40 bg-primary/10 text-foreground"
                          : "bg-background text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    {state === "all" ? (
                      <Check className="size-3" />
                    ) : state === "some" ? (
                      <Minus className="size-3" />
                    ) : null}
                    <span className="max-w-36 truncate">{group.label}</span>
                    <span className="opacity-70 tabular-nums">{group.ids.length}</span>
                  </button>
                )
              })}
            </div>
          ) : null}

          {tags.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t("serverPicker.tags")}>
              <span className="inline-flex items-center gap-1 text-[11px] text-muted-foreground">
                <Tag className="size-3" aria-hidden="true" />
              </span>
              {tags.map(([tag, ids]) => {
                const count = ids.filter((serverId) => selected.has(serverId)).length
                const state = count === ids.length ? "all" : count > 0 ? "some" : "none"
                return (
                  <button
                    key={tag}
                    type="button"
                    disabled={disabled}
                    aria-pressed={state === "all"}
                    onClick={() => toggle(ids)}
                    className={cn(
                      "inline-flex items-center gap-1.5 rounded-md border px-2 py-0.5 text-xs transition-colors",
                      state === "all"
                        ? "border-primary bg-primary text-primary-foreground"
                        : state === "some"
                          ? "border-primary/40 bg-primary/10 text-foreground"
                          : "bg-background text-muted-foreground hover:border-foreground/25 hover:text-foreground",
                    )}
                  >
                    {state === "all" ? (
                      <Check className="size-3" />
                    ) : state === "some" ? (
                      <Minus className="size-3" />
                    ) : null}
                    <span className="max-w-32 truncate">{tag}</span>
                    <span className="opacity-70 tabular-nums">{ids.length}</span>
                  </button>
                )
              })}
            </div>
          ) : null}
        </div>
      ) : null}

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
          <ListScroll className="max-h-52" contentClassName="divide-y divide-divider">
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
                    <div className="hidden shrink-0 flex-wrap gap-1 sm:flex">
                      {server.tags.slice(0, 2).map((tag) => (
                        <Badge key={tag} variant="secondary" className="h-5 px-1.5 text-[10px] font-normal">
                          {tag}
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

      {/* Compact removable summary when filtered or many servers exist */}
      {value.length > 0 && value.length <= 12 && (query.trim() || servers.length > 6) ? (
        <div className="flex flex-wrap gap-1.5" aria-label={t("serverPicker.selected")}>
          {value.map((serverId) => (
            <Badge key={serverId} variant="secondary" className="max-w-full gap-1 pr-1 font-normal">
              <span className="max-w-40 truncate">{serverName(serverId)}</span>
              <button
                type="button"
                disabled={disabled}
                className="rounded-sm opacity-60 hover:opacity-100"
                aria-label={t("serverPicker.remove", { name: serverName(serverId) })}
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
