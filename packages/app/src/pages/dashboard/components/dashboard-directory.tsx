import { useId, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Search, Terminal, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { getServerIdentity } from "@/lib/server-utils"
import { cn } from "@/lib/utils"
import type { DashboardOverview, OverviewRegionServer } from "@/lib/api/dashboard"
import { DashboardRegionPanel } from "./dashboard-region-panel"
import "../overview-page.css"

export type DirectoryServer = Omit<OverviewRegionServer, "name" | "connected"> & {
  name?: string
  group?: string
  region?: string
  lastConnected?: string
  reachability?: "reachable" | "unreachable"
  connected?: boolean
}

export interface ConsoleSession {
  id: string
  name: string
  serverId?: string
  phase: "connected" | "reconnecting" | "disconnected"
  failed: boolean
}

export const DIRECTORY_PAGE_SIZE = 8

export function useDirectoryFilter() {
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [country, setCountry] = useState<string | null>(null)
  const selectRegion = (code: string | null) => {
    setPage(1)
    setQuery("")
    setCountry(code)
  }
  const search = (value: string) => {
    setPage(1)
    setQuery(value)
  }
  return { query, search, page, setPage, country, selectRegion }
}

function address(server: DirectoryServer) {
  return getServerIdentity(server).address
}

export function matchesDirectorySearch(server: DirectoryServer, query: string) {
  return [server.name, address(server), server.group, server.region].some(
    value => value?.toLowerCase().includes(query.trim().toLowerCase()),
  )
}

interface DirectoryProps {
  overview?: DashboardOverview
  inventory: DirectoryServer[]
  total: number
  filter: ReturnType<typeof useDirectoryFilter>
  sessions: ConsoleSession[]
  actions?: ReactNode
  loading: boolean
  refreshing: boolean
  failed: boolean
  onRefresh: () => void
  onResume: (id: string) => void
  onConnect?: (id: string) => void
  hostActions?: (id: string) => ReactNode
}

function DirectoryRow({ server, onConnect, hostActions }: { server: DirectoryServer } & Pick<DirectoryProps, "onConnect" | "hostActions">) {
  const { t, i18n } = useTranslation("dashboard")
  const [expanded, setExpanded] = useState(false)
  const detailId = useId()
  const { label: title, address: target, hasDistinctName } = getServerIdentity(server)
  const last = server.lastConnected ? new Date(server.lastConnected) : null
  const lastSeen = last && Number.isFinite(last.getTime()) ? last.toLocaleString(i18n.language) : undefined
  const details = [[t("group"), server.group?.trim()], [t("region"), server.region?.trim()], [t("lastConnected"), lastSeen]]
  const hasMetadata = hasDistinctName || details.some(([, value]) => Boolean(value))
  const canExpand = hasMetadata || target.length > 26 || Boolean(hostActions)
  const status = server.connected === true ? "statusConnected" : server.connected === false ? "statusDisconnected" : "unknown"
  const reachability = server.reachability ?? "unmeasured"
  return (
    <li className="console-host-row min-w-0" data-open={expanded || undefined}>
      <div className="console-host">
        {canExpand ? (
          <button className="flex min-w-0 items-center gap-2 rounded-md py-2.5 text-left"
            onClick={() => setExpanded(value => !value)} aria-expanded={expanded}
            aria-controls={expanded && (hasMetadata || hostActions) ? detailId : undefined} type="button">
            <ChevronDown aria-hidden="true" className={cn("size-3.5 shrink-0 text-muted-foreground", !expanded && "-rotate-90")} />
            <span className="min-w-0">
              <span className={cn("block font-medium", expanded && !hasDistinctName ? "select-text [overflow-wrap:anywhere]" : "truncate", !hasDistinctName && "font-mono text-[13px]")} title={title}>{title}</span>
              {hasDistinctName && !expanded && <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground" title={target}>{target}</span>}
            </span>
          </button>
        ) : <span className="min-w-0 truncate py-2.5 pl-[1.375rem] font-mono text-[13px] font-medium" title={title}>{title}</span>}
        <div className="console-signals">
          <span className={cn("console-signal", reachability === "unreachable" ? "text-negative" : reachability === "reachable" ? "text-positive" : "text-muted-foreground")} title={t(reachability)}>
            <span className="sr-only">{t("reachability")}: {t(reachability)}</span>
            <span aria-hidden="true" className="console-inline-label">{t("reachability")} · </span>
            {reachability === "unmeasured" ? <span aria-hidden="true">—</span> : <span aria-hidden="true">{t(reachability)}</span>}
          </span>
          <span className={cn("console-signal", server.connected ? "text-positive" : "text-muted-foreground")} title={t(status)}>
            <span className="sr-only">SSH: {t(status)}</span>
            <span aria-hidden="true" className="console-inline-label">SSH · </span>
            <span aria-hidden="true">{status === "unknown" ? "—" : t(status)}</span>
          </span>
        </div>
        {onConnect && (
          <Button size="sm" variant="ghost" className="justify-self-end" onClick={() => onConnect(server.id)} aria-label={t("orbitConnectServer", { name: title })}>
            <Terminal /><span className="hidden sm:inline">{t("connect")}</span>
          </Button>
        )}
      </div>
      {expanded && (hasMetadata || hostActions) && (
        <div id={detailId} className="console-host-detail">
          {hasMetadata && <dl className="grid gap-3 text-xs sm:grid-cols-2">
            {hasDistinctName && <div className="min-w-0 sm:col-span-2">
              <dt className="text-muted-foreground">{t("address")}</dt>
              <dd className="mt-0.5 select-text font-mono tabular-nums [overflow-wrap:anywhere]">{target}</dd>
            </div>}
            {details.map(([label, value]) => value ? (
              <div key={label} className="min-w-0">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="mt-0.5 select-text tabular-nums [overflow-wrap:anywhere]">{value}</dd>
              </div>
            ) : null)}
          </dl>}
          {hostActions?.(server.id)}
        </div>
      )}
    </li>
  )
}

export function DashboardDirectory({
  overview, inventory, total, sessions, filter, actions, loading, refreshing, failed,
  onRefresh, onResume, onConnect, hostActions,
}: DirectoryProps) {
  const { t, i18n } = useTranslation("dashboard")
  const { t: common } = useTranslation("common")
  const { query, page, country, search, selectRegion, setPage } = filter
  const searchRef = useRef<HTMLInputElement>(null)
  const number = (value?: number) => value == null ? "—" : value.toLocaleString(i18n.language)
  const regions = useMemo(() => (overview?.distribution ?? [])
    .filter(item => item.country_code.trim() && item.country_code.trim().toUpperCase() !== "LAN" && item.count > 0)
    .sort((a, b) => b.count - a.count || a.country_code.localeCompare(b.country_code)), [overview])
  const region = regions.find(item => item.country_code === country)
  const regionalHosts = useMemo(() => !country ? undefined : (region?.servers ?? [])
    .map(server => ({ ...server, region: region?.region }))
    .filter(server => matchesDirectorySearch(server, query)), [country, region, query])
  const snapshot = useMemo(() => new Map(regions.flatMap(place =>
    place.servers.map(host => [host.id, { connected: host.connected, region: place.region }] as const),
  )), [regions])
  const local = new Set(sessions.filter(session => session.phase === "connected").map(session => session.serverId))
  const count = regionalHosts?.length ?? total
  const pageCount = Math.max(1, Math.ceil(count / DIRECTORY_PAGE_SIZE))
  const visiblePage = Math.min(page, pageCount)
  const first = (visiblePage - 1) * DIRECTORY_PAGE_SIZE
  const rows = regionalHosts ? regionalHosts.slice(first, first + DIRECTORY_PAGE_SIZE) : inventory
  const stats = overview?.stats
  const pending = loading && !region
  const pendingRows = Math.min(DIRECTORY_PAGE_SIZE, Math.max(1, count ? count - first : 3))
  return (
    <div className="workspace-page workspace-gutters console-home">
      <div className="workspace-toolbar justify-between gap-y-2">
        <div className="workspace-toolbar gap-x-2">{actions}</div>
        <Button size="icon-sm" variant="ghost" onClick={onRefresh} disabled={refreshing} aria-label={common("refresh")} title={common("refresh")}>
          <RefreshCw className={refreshing ? "motion-safe:animate-spin" : ""} />
        </Button>
      </div>
      {failed && (
        <div role="alert" className="workspace-toolbar mt-3 justify-between rounded-md bg-negative/5 px-3 py-2 text-sm text-negative">
          <span>{t("orbitDataUnavailable")}</span>
          <Button variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>{common("retry")}</Button>
        </div>
      )}
      <dl className="console-stats">
        {[
          [t("servers"), number(stats?.total_servers)],
          [t("sshHosts"), number(stats?.connected_servers)],
          [t("orbitSessions"), number(stats?.active_sessions)],
          [t("orbitTodayCommands"), number(stats?.today_executions)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>

      <div className="console-columns">
        <div className="min-w-0 space-y-7">
          {sessions.length > 0 && (
            <section aria-label={t("continueSession")}>
              <h2 className="workspace-section-heading">{t("continueSession")}</h2>
              <ul className="mt-3 max-h-44 space-y-0.5 overflow-y-auto overscroll-contain scrollbar-custom">
                {sessions.map(session => (
                  <li key={session.id}>
                    <button type="button" onClick={() => onResume(session.id)} className="flex min-h-10 w-full items-center gap-2 rounded-md px-1.5 py-2 text-left hover:bg-surface-hover">
                      <Terminal className="size-4 shrink-0 text-muted-foreground" />
                      <span title={session.name} className="min-w-0 flex-1 truncate font-medium">{session.name}</span>
                      <span className={`shrink-0 text-xs ${session.failed ? "text-negative" : session.phase === "connected" ? "text-positive" : "text-muted-foreground"}`}>
                        {t(session.failed ? "sessionFailed" : session.phase === "connected" ? "statusConnected" : session.phase === "reconnecting" ? "reconnecting" : "statusDisconnected")}
                      </span>
                      <ArrowRight className="size-4 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section aria-labelledby="console-hosts" id="dashboard-region-servers" tabIndex={-1}>
            <div className="console-section-toolbar workspace-toolbar justify-between">
              <h2 id="console-hosts" className="workspace-section-heading">{t("servers")}</h2>
              {country && (
                <Button variant="ghost" size="sm" className="bg-surface-hover" onClick={() => selectRegion(null)} aria-label={t("orbitCloseRegionServers")}>
                  <span className="max-w-40 truncate">{region?.region || country}</span><X />
                </Button>
              )}
              <div className="relative ml-auto flex min-w-0 flex-1 basis-44 items-center sm:max-w-80">
                <Search className="pointer-events-none absolute left-2.5 size-4 text-muted-foreground" />
                <Input
                  ref={searchRef}
                  className="h-9 pr-9 pl-8"
                  aria-label={t("findHost")}
                  value={query}
                  onChange={event => search(event.target.value)}
                  placeholder={t("findHost")}
                  onKeyDown={event => {
                    if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                      if (query) search("")
                      else selectRegion(null)
                    }
                  }}
                />
                {query && <Button size="icon-sm" variant="ghost" className="absolute right-0.5" aria-label={common("clearSearch")} title={common("clearSearch")} onClick={() => { search(""); searchRef.current?.focus({ preventScroll: true }) }}><X /></Button>}
              </div>
            </div>
            <div className="console-inventory" data-connect={onConnect ? "true" : undefined}>
              <div className="console-host console-heading" aria-hidden="true">
                <span className="console-host-heading">{t("host")}</span>
                <div className="console-signals"><span>{t("reachability")}</span><span>SSH</span></div>
              </div>
              <ul aria-busy={pending} className="min-w-0">
                {pending ? (
                  Array.from({ length: pendingRows }, (_, index) => (
                    <li key={index} className="console-pending-row flex items-center gap-2.5 px-1.5" aria-hidden={index > 0}>
                      {index === 0 && <span role="status" className="sr-only">{common("loading")}</span>}
                      <span aria-hidden="true" className="h-2.5 w-3.5 rounded-sm bg-muted" />
                      <span aria-hidden="true" className="w-32 max-w-[55%] space-y-1.5">
                        <span className="block h-3 rounded-sm bg-muted" />
                        <span className="block h-2 w-4/5 rounded-sm bg-muted/55" />
                      </span>
                    </li>
                  ))
                ) : rows.length === 0 ? (
                  <li className="space-y-2 p-8 text-center text-muted-foreground">
                    <p>{failed ? t("orbitDataUnavailable") : query || country ? t("quickAccessSearchEmpty") : t("noServers")}</p>
                    {(query || country || page > 1) && <Button size="sm" variant="outline" onClick={() => selectRegion(null)}>{common("tableClearFilters")}</Button>}
                  </li>
                ) : rows.map(host => (
                  <DirectoryRow
                    key={host.id}
                    server={{
                      ...host,
                      region: host.region || snapshot.get(host.id)?.region,
                      connected: local.has(host.id) ? true : (host.connected ?? snapshot.get(host.id)?.connected),
                    }}
                    onConnect={onConnect}
                    hostActions={hostActions}
                  />
                ))}
              </ul>
              {count > DIRECTORY_PAGE_SIZE && (
                <div className="mt-2 flex items-center justify-end gap-2 px-1 py-1 text-xs tabular-nums">
                  <span aria-live="polite" className="mr-auto text-muted-foreground">{pending
                    ? "—"
                    : common("tableRange", { from: first + 1, to: Math.min(first + rows.length, count), total: count })}</span>
                  <Button size="icon-sm" variant="ghost" aria-disabled={pending || visiblePage <= 1} className="aria-disabled:opacity-45"
                    onClick={() => { if (!pending && visiblePage > 1) setPage(visiblePage - 1) }} aria-label={common("tablePrevPage")}><ChevronLeft /></Button>
                  {number(visiblePage)} / {number(pageCount)}
                  <Button size="icon-sm" variant="ghost" aria-disabled={pending || visiblePage >= pageCount} className="aria-disabled:opacity-45"
                    onClick={() => { if (!pending && visiblePage < pageCount) setPage(visiblePage + 1) }} aria-label={common("tableNextPage")}><ChevronRight /></Button>
                </div>
              )}
            </div>
          </section>
        </div>
        <DashboardRegionPanel regions={regions} totalServers={stats?.total_servers} country={country} onSelect={selectRegion} />
      </div>
    </div>
  )
}
