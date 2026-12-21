import { useLayoutEffect, useMemo, useRef } from "react"
import { Search, Star, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { RollingNumber } from "@/components/motion/rolling-number"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { ListScroll } from "@/components/ui/scroll-area"
import { getServerIdentity } from "@/lib/server-utils"
import { regionCode, regionName, shortTime, type DirectoryServer, type ServerView } from "./dashboard-data"

interface ConnectionRailProps {
  hosts: Map<string, DirectoryServer>
  country: string | null
  selectedId?: string
  favorites: Set<string>
  view: ServerView
  query: string
  now: number
  saving: boolean
  loading: boolean
  failed: boolean
  onView: (view: ServerView) => void
  onQuery: (query: string) => void
  onClearRegion: () => void
  onSelect: (id: string | null) => void
  onHover: (id: string | null) => void
  onFavorite: (id: string) => void
}

export function DashboardConnectionRail({
  hosts, country, selectedId, favorites, view, query, now, saving, loading, failed,
  onView, onQuery, onClearRegion, onSelect, onHover, onFavorite,
}: ConnectionRailProps) {
  const { t, i18n } = useTranslation("dashboard")
  const language = i18n.language
  const viewport = useRef<HTMLDivElement>(null)
  const selectedRow = useRef<HTMLButtonElement>(null)
  const servers = useMemo(() => {
    const term = query.trim().toLowerCase()
    const result = [...hosts.values()].filter(server => {
      if (country && regionCode(server) !== country) return false
      if (view === "activeHosts" && !server.connected) return false
      if (view === "favorites" && !favorites.has(server.id)) return false
      if (view === "recentHosts" && !Number.isFinite(Date.parse(server.last_connected ?? ""))) return false
      return !term || [server.name, server.group, server.region, server.countryCode, getServerIdentity(server).address]
        .some(value => value?.toLowerCase().includes(term))
    })
    if (view === "recentHosts") result.sort((a, b) => Date.parse(b.last_connected!) - Date.parse(a.last_connected!))
    return result
  }, [country, favorites, hosts, query, view])

  useLayoutEffect(() => { viewport.current?.scrollTo({ top: 0 }) }, [country, query, view])
  useLayoutEffect(() => {
    const row = selectedRow.current
    const container = viewport.current
    if (!row || !container) return
    const item = row.getBoundingClientRect()
    const box = container.getBoundingClientRect()
    if (item.top < box.top) container.scrollTop += item.top - box.top
    else if (item.bottom > box.bottom) container.scrollTop += item.bottom - box.bottom
  }, [selectedId, country, query, view])

  const location = (code: string, fallback?: string) => regionName(code, fallback, language, t("unlocatedRegion"))
  const empty = loading ? t("loadingHosts") : failed && !hosts.size ? t("unavailable") :
    query || country ? t("quickAccessSearchEmpty") : t(view === "allHosts" ? "noServers" :
      view === "activeHosts" ? "noActiveHosts" : view === "favorites" ? "noFavorites" : "noRecentHosts")
  return (
    <aside id="dashboard-region-servers" tabIndex={-1} className="console-connection-rail" aria-label={t("connectionRailLabel")}>
      <div className="flex h-8 shrink-0 items-center gap-2">
        <h2 className="truncate text-sm font-semibold">{country ? location(country) : t("servers")}</h2>
        <span className="text-xs text-muted-foreground tabular-nums"><RollingNumber value={String(servers.length)} /></span>
        {country && <Button variant="ghost" size="icon-sm" className="size-6" onClick={onClearRegion}
          title={t("clearRegion")} aria-label={t("clearRegion")}><X /></Button>}
      </div>
      <div className="relative my-2">
        <Search className="pointer-events-none absolute top-2 left-2 size-4 text-muted-foreground" />
        <Input type="search" className="h-8 pl-8 text-xs md:text-xs" value={query} placeholder={t("findHost")}
          aria-label={t("findHost")} onChange={event => onQuery(event.target.value)} />
      </div>
      <div className="console-switches mb-1" role="group" aria-label={t("connectionRailLabel")}>
        {(["allHosts", "recentHosts", "favorites", "activeHosts"] as const).map(key =>
          <button type="button" key={key} aria-pressed={view === key} onClick={() => onView(key)}>{t(key)}</button>)}
      </div>
      <ListScroll outside ref={viewport} className="min-h-0 flex-1" onMouseLeave={() => onHover(null)}>
        {!servers.length && <p className="console-empty" role="status">{empty}</p>}
        {servers.map(server => {
          const active = selectedId === server.id
          const starred = favorites.has(server.id)
          const label = server.name || server.host
          const starLabel = t(starred ? "unfavoriteHost" : "favoriteHost", { name: label })
          const last = server.last_connected && Number.isFinite(Date.parse(server.last_connected)) ? server.last_connected : undefined
          const place = location(regionCode(server), server.region)
          return (
            <div key={server.id} className="console-host group" data-selected={active}
              onMouseEnter={() => onHover(server.id)} onMouseLeave={() => onHover(null)}>
              <button type="button" className="console-host-button" aria-pressed={active}
                ref={active ? selectedRow : undefined} onClick={() => onSelect(active ? null : server.id)}
                onFocus={() => onHover(server.id)} onBlur={() => onHover(null)}
                title={`${label} · ${getServerIdentity(server).address} · ${place}`}>
                <span className={`console-status-dot ${server.connected ? "is-connected" : ""}`} aria-hidden />
                <span className="truncate">{label}</span>
                {!country && <span className="truncate text-xs text-muted-foreground">{place}</span>}
                <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                  {server.connected ? t("statusConnected") : last ?
                    <time dateTime={last} title={new Date(last).toLocaleString(language)}>
                      <span className="sr-only">{t("lastConnected")} </span>{shortTime(last, language, now)}
                    </time> : "—"}
                </span>
              </button>
              <button type="button" className="console-favorite" title={starLabel} aria-label={starLabel}
                disabled={saving} aria-pressed={starred} onClick={() => onFavorite(server.id)}>
                <Star className="size-3.5" fill={starred ? "currentColor" : "none"} />
              </button>
            </div>
          )
        })}
      </ListScroll>
    </aside>
  )
}
