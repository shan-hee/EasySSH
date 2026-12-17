import { RollingNumber } from "@/components/motion/rolling-number"
import { useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { ArrowRight, ChevronDown, ChevronLeft, ChevronRight, RefreshCw, Terminal, X } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/input"
import { ListScroll } from "@/components/ui/scroll-area"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import { ServerSystemIcon } from "@/components/servers/server-system-icon"
import { formatRegionName } from "@/lib/region-display"
import { getServerIdentity } from "@/lib/server-utils"
import { cn } from "@/lib/utils"
import type { DashboardOverview, OverviewRegionServer } from "@/lib/api/dashboard"
import { DashboardRegionPanel } from "./dashboard-region-panel"
import "../overview-page.css"

export type DirectoryServer = Omit<OverviewRegionServer, "name" | "connected"> & {
  name?: string
  os?: string
  countryCode?: string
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
  showReachability?: boolean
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
  onOpenServers?: () => void
  onOpenTasks?: () => void
  hostActions?: (server: DirectoryServer) => ReactNode
}

function DirectoryRow({
  server,
  showReachability,
  onConnect,
  hostActions,
}: {
  server: DirectoryServer
  showReachability: boolean
} & Pick<DirectoryProps, "onConnect" | "hostActions">) {
  const { t, i18n } = useTranslation("dashboard")
  const [expanded, setExpanded] = useState(false)
  const rowRef = useRef<HTMLLIElement>(null)
  useLayoutEffect(() => {
    if (expanded) rowRef.current?.scrollIntoView({ block: "nearest" })
  }, [expanded])
  const detailId = useId()
  const { label: title, address: target, hasDistinctName } = getServerIdentity(server)
  const localizedRegion = formatRegionName(server.countryCode, server.region, i18n.language)
  const last = server.lastConnected ? new Date(server.lastConnected) : null
  const lastSeen = last && Number.isFinite(last.getTime()) ? last.toLocaleString(i18n.language) : undefined
  const details = [
    [t("group"), server.group?.trim()],
    [t("region"), localizedRegion || undefined],
    [t("lastConnected"), lastSeen],
  ]
  const hasMetadata = hasDistinctName || details.some(([, value]) => Boolean(value))
  const canExpand = hasMetadata || target.length > 26 || Boolean(hostActions)
  const status = server.connected === true ? "statusConnected" : server.connected === false ? "statusDisconnected" : "unknown"
  const reachability = server.reachability ?? "unmeasured"
  const secondaryMeta = [localizedRegion, server.group?.trim()].filter(Boolean).join(" · ")

  return (
    <li ref={rowRef} className="console-host-row min-w-0" data-open={expanded || undefined}>
      <div className="console-host">
        {canExpand ? (
          <button
            className="flex min-w-0 items-center gap-2 rounded-md py-2.5 text-left"
            onClick={() => setExpanded(value => !value)}
            aria-expanded={expanded}
            aria-controls={expanded && (hasMetadata || hostActions) ? detailId : undefined}
            type="button"
          >
            <ChevronDown
              aria-hidden="true"
              className={cn("size-3.5 shrink-0 text-muted-foreground transition-transform duration-150", !expanded && "-rotate-90")}
            />
            <ServerSystemIcon server={server} size={16} />
            <span className="min-w-0">
              <span
                className={cn(
                  "block font-medium",
                  expanded && !hasDistinctName ? "select-text [overflow-wrap:anywhere]" : "truncate",
                  !hasDistinctName && "font-mono text-[13px]",
                )}
                title={title}
              >
                {title}
              </span>
              {hasDistinctName && (
                <span className="mt-0.5 block truncate font-mono text-xs text-muted-foreground dark:text-detail-foreground" title={target}>
                  {target}
                </span>
              )}
            </span>
          </button>
        ) : (
          <span className="flex min-w-0 items-center gap-2 py-2.5 pl-[1.375rem]">
            <ServerSystemIcon server={server} size={16} />
            <span className="min-w-0 truncate font-mono text-[13px] font-medium" title={title}>{title}</span>
          </span>
        )}
        <div className="console-signals">
          {showReachability ? (
            <span className="console-signal" title={t(reachability)}>
              <span className="sr-only">{t("reachability")}: {t(reachability)}</span>
              <span aria-hidden="true" className="console-inline-label text-muted-foreground">{t("reachability")} · </span>
              {reachability === "unmeasured" ? (
                <span aria-hidden="true" className="text-muted-foreground">—</span>
              ) : (
                <span aria-hidden="true"><InlineStatusBadge status={reachability} label={t(reachability)} /></span>
              )}
            </span>
          ) : (
            <span className="console-signal min-w-0 truncate text-muted-foreground" title={secondaryMeta || undefined}>
              <span aria-hidden="true" className="console-inline-label">{t("region")} · </span>
              {secondaryMeta || "—"}
            </span>
          )}
          <span className="console-signal" title={t(status)}>
            <span className="sr-only">SSH: {t(status)}</span>
            <span aria-hidden="true" className="console-inline-label text-muted-foreground">SSH · </span>
            {status === "unknown" ? (
              <span aria-hidden="true" className="text-muted-foreground">—</span>
            ) : (
              <span aria-hidden="true"><InlineStatusBadge status={server.connected ? "connected" : "inactive"} label={t(status)} /></span>
            )}
          </span>
        </div>
        {onConnect && (
          <Button
            size="sm"
            variant="ghost"
            className="justify-self-end text-muted-foreground dark:text-foreground hover:text-foreground"
            onClick={() => onConnect(server.id)}
            aria-label={t("orbitConnectServer", { name: title })}
          >
            <Terminal /><span className="hidden sm:inline">{t("connect")}</span>
          </Button>
        )}
      </div>
      {expanded && (hasMetadata || hostActions) && (
        <div id={detailId} className="console-host-detail">
          {hasMetadata && (
            <dl className="flex flex-wrap gap-x-8 gap-y-2 text-xs">
              {hasDistinctName && (
                <div className="min-w-0">
                  <dt className="text-muted-foreground">{t("address")}</dt>
                  <dd className="mt-0.5 select-text font-mono tabular-nums [overflow-wrap:anywhere]">{target}</dd>
                </div>
              )}
              {details.map(([label, value]) => value ? (
                <div key={label} className="min-w-0">
                  <dt className="text-muted-foreground">{label}</dt>
                  <dd className="mt-0.5 select-text tabular-nums [overflow-wrap:anywhere]">{value}</dd>
                </div>
              ) : null)}
            </dl>
          )}
          {hostActions?.(server)}
        </div>
      )}
    </li>
  )
}

export function DashboardDirectory(props: DirectoryProps) {
  return (
    <div className="workspace-frame-inset">
      <div className="workspace-frame console-frame scrollbar-custom min-h-0 flex-1">
        <DirectoryContent {...props} />
      </div>
    </div>
  )
}

function DirectoryContent({
  overview, inventory, total, sessions, filter, actions, loading, refreshing, failed,
  onRefresh, onResume, onConnect, onOpenServers, onOpenTasks, hostActions, showReachability = false,
}: DirectoryProps) {
  const { t, i18n } = useTranslation("dashboard")
  const { t: common } = useTranslation("common")
  const { query, page, country, search, selectRegion, setPage } = filter
  const number = (value?: number) => value == null ? "—" : value.toLocaleString(i18n.language)
  const regions = useMemo(() => (overview?.distribution ?? [])
    .filter(item => item.country_code.trim() && item.country_code.trim().toUpperCase() !== "LAN" && item.count > 0)
    .sort((a, b) => b.count - a.count || a.country_code.localeCompare(b.country_code)), [overview?.distribution])
  const region = regions.find(item => item.country_code === country)
  const activeRegionLabel = country ? formatRegionName(country, region?.region, i18n.language) : null
  const regionalHosts = useMemo(() => !country ? undefined : (region?.servers ?? [])
    .map(server => ({ ...server, countryCode: country, region: region?.region }))
    .filter(server => matchesDirectorySearch(server, query)), [country, region, query])
  const snapshot = useMemo(() => new Map(regions.flatMap(place =>
    place.servers.map(host => [host.id, { connected: host.connected, region: place.region, countryCode: place.country_code }] as const),
  )), [regions])
  const local = new Set(sessions.filter(session => session.phase === "connected").map(session => session.serverId))
  const count = regionalHosts?.length ?? total
  const pageCount = Math.max(1, Math.ceil(count / DIRECTORY_PAGE_SIZE))
  const visiblePage = Math.min(page, pageCount)
  const hostsViewport = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    if (hostsViewport.current) hostsViewport.current.scrollTop = 0
  }, [country, query, visiblePage])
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
        {([
          { key: "servers", label: t("servers"), value: number(stats?.total_servers), open: onOpenServers },
          { key: "connected", label: t("sshHosts"), value: number(stats?.connected_servers), open: undefined },
          { key: "sessions", label: t("orbitSessions"), value: number(stats?.active_sessions), open: undefined },
          { key: "today", label: t("orbitTodayCommands"), value: number(stats?.today_executions), open: onOpenTasks },
        ] as const).map((item) => (
          <div key={item.key} className="relative">
            <dt>{item.label}</dt>
            <dd>
              {item.open ? (
                <button type="button" onClick={item.open} aria-label={`${item.label} ${item.value}`}
                  className="cursor-pointer after:absolute after:-inset-1.5 after:rounded-md hover:after:bg-foreground/5 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-ring">
                  <RollingNumber value={item.value} />
                </button>
              ) : <RollingNumber value={item.value} />}
            </dd>
          </div>
        ))}
      </dl>

      <div className="console-columns">
        <div className="console-directory min-w-0">
          {sessions.length > 0 && (
            <section aria-label={t("continueSession")}>
              <h2 className="workspace-section-heading">{t("continueSession")}</h2>
              <ListScroll outside className="console-sessions mt-3">
                <ul className="space-y-0.5">
                  {sessions.map(session => (
                    <li key={session.id}>
                      <button type="button" onClick={() => onResume(session.id)} className="flex min-h-10 w-full items-center gap-2 rounded-md px-1.5 py-2 text-left hover:bg-surface-hover">
                        <Terminal className="size-4 shrink-0 text-muted-foreground" />
                        <span title={session.name} className="min-w-0 flex-1 truncate font-medium">{session.name}</span>
                        <InlineStatusBadge
                          status={session.failed ? "failure" : session.phase === "connected" ? "connected" : "inactive"}
                          label={t(session.failed ? "sessionFailed" : session.phase === "connected" ? "statusConnected" : session.phase === "reconnecting" ? "reconnecting" : "statusDisconnected")}
                        />
                        <ArrowRight className="size-4 text-muted-foreground" />
                      </button>
                    </li>
                  ))}
                </ul>
              </ListScroll>
            </section>
          )}

          <section className="console-servers" aria-labelledby="console-hosts" id="dashboard-region-servers" tabIndex={-1}>
            <div className="console-section-toolbar workspace-toolbar justify-between">
              <div className="flex min-w-0 items-center gap-2">
                <h2 id="console-hosts" className="workspace-section-heading">{t("servers")}</h2>
                {activeRegionLabel && (
                  <Button variant="ghost" size="sm" className="h-7 bg-surface-selected px-2 text-xs" onClick={() => selectRegion(null)} aria-label={t("orbitCloseRegionServers")}>
                    <span className="max-w-40 truncate">{activeRegionLabel}</span>
                    <X className="size-3.5" />
                  </Button>
                )}
              </div>
              <SearchInput
                id="dashboard-host-search"
                name="dashboardHostSearch"
                className="ml-auto h-9 min-w-0 flex-1 basis-44 sm:max-w-80"
                aria-label={t("findHost")}
                value={query}
                onChange={event => search(event.target.value)}
                clearAction={{ label: common("clearSearch"), onClear: () => search("") }}
                placeholder={t("findHost")}
                onKeyDown={event => {
                  if (event.key === "Escape" && !event.nativeEvent.isComposing) {
                    event.preventDefault()
                    if (query) search("")
                    else selectRegion(null)
                  }
                }}
              />
            </div>
            <div className="console-inventory" data-connect={onConnect ? "true" : undefined}>
              <div className="console-host console-heading" aria-hidden="true">
                <span className="console-host-heading">{t("host")}</span>
                <div className="console-signals">
                  <span>{showReachability ? t("reachability") : `${t("region")} / ${t("group")}`}</span>
                  <span>SSH</span>
                </div>
              </div>
              <ListScroll outside ref={hostsViewport} className="console-host-scroll">
                <ul aria-busy={pending} className="console-host-list min-w-0">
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
                      showReachability={showReachability}
                      server={{
                        ...host,
                        countryCode: host.countryCode || snapshot.get(host.id)?.countryCode,
                        region: host.region || snapshot.get(host.id)?.region,
                        connected: local.has(host.id) ? true : (host.connected ?? snapshot.get(host.id)?.connected),
                      }}
                      onConnect={onConnect}
                      hostActions={hostActions}
                    />
                  ))}
                </ul>
              </ListScroll>
              {count > DIRECTORY_PAGE_SIZE && (
                <div className="mt-2.5 flex shrink-0 items-center justify-end gap-2 px-1 py-1 text-xs tabular-nums">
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
