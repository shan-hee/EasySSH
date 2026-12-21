import { RollingNumber } from "@/components/motion/rolling-number"
import { lazy, Suspense, useId, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { ChevronDown, Terminal } from "lucide-react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"
import { ServerSystemIcon } from "@/components/servers/server-system-icon"
import { formatRegionName } from "@/lib/region-display"
import { getServerIdentity } from "@/lib/server-utils"
import { cn } from "@/lib/utils"
import type { DashboardOverview, OverviewRegionServer } from "@/lib/api/dashboard"
import { DashboardRegionPanel } from "./dashboard-region-panel"
import { DashboardConnectionRail } from "./dashboard-connection-rail"
import "../overview-page.css"

const Globe = lazy(() => import("./dashboard-globe").then(module => ({ default: module.DashboardGlobe })))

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
  sessions?: ConsoleSession[]
  actions?: ReactNode
  loading: boolean
  refreshing: boolean
  failed: boolean
  onRefresh: () => void
  onResume?: (id: string) => void
  onConnect?: (id: string) => void
  onOpenServers?: () => void
  onOpenTasks?: () => void
  onOpenSftp?: (id: string) => void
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
  const frameRef = useRef<HTMLDivElement>(null)
  return (
    <div className="workspace-frame-inset">
      <div ref={frameRef} className="workspace-frame console-frame scrollbar-custom min-h-0 flex-1">
        <DirectoryContent {...props} frameRef={frameRef} />
      </div>
    </div>
  )
}

function DirectoryContent({
  overview, inventory, filter, failed, refreshing, onRefresh, onConnect, onOpenServers, onOpenTasks,
  onOpenSftp, frameRef,
}: DirectoryProps & { frameRef: React.RefObject<HTMLDivElement | null> }) {
  const { t, i18n } = useTranslation("dashboard")
  const { t: common } = useTranslation("common")
  const { country, selectRegion } = filter
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null)
  const [hoveredServerId, setHoveredServerId] = useState<string | null>(null)
  const [globeCenter, setGlobeCenter] = useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const statsRef = useRef<HTMLDListElement>(null)
  const rightPanelsRef = useRef<HTMLDivElement>(null)
  const number = (value?: number) => value == null ? "—" : value.toLocaleString(i18n.language)
  const regions = useMemo(() => (overview?.distribution ?? [])
    .filter(item => item.country_code.trim() && item.country_code.trim().toUpperCase() !== "LAN" && item.count > 0)
    .sort((a, b) => b.count - a.count || a.country_code.localeCompare(b.country_code)), [overview?.distribution])
  const stats = overview?.stats

  const handleSelectCountry = (code: string | null) => {
    setSelectedServerId(null)
    selectRegion(code)
  }

  const handleSelectServer = (id: string | null, countryCode?: string | null) => {
    setSelectedServerId(id)
    if (id && countryCode && countryCode !== country && regions.some(item => item.country_code === countryCode)) {
      selectRegion(countryCode)
    }
  }

  useLayoutEffect(() => {
    const rightPanels = rightPanelsRef.current
    const frame = frameRef.current ?? rightPanels?.closest<HTMLElement>(".console-frame") ?? null
    const statsEl = statsRef.current
    if (!frame || !rightPanels) return

    const updateCenter = (x: number | null, y: number | null) => {
      setGlobeCenter(prev => prev.x === x && prev.y === y ? prev : { x, y })
    }
    const measure = () => {
      if (!window.matchMedia("(min-width: 64rem)").matches) {
        updateCenter(null, null)
        return
      }
      const frameRect = frame.getBoundingClientRect()
      const rightRect = rightPanels.getBoundingClientRect()
      const statsRect = statsEl?.getBoundingClientRect()
      const leftEdge = statsRect ? Math.max(0, statsRect.left - frameRect.left) : 0
      const rightEdge = rightRect.left - frameRect.left
      const openWidth = rightEdge - leftEdge
      const x = openWidth > 120 ? leftEdge + openWidth / 2 : null
      const statsBottom = statsRect ? Math.max(0, statsRect.bottom - frameRect.top) : 0
      const y = frameRect.height > statsBottom ? statsBottom + (frameRect.height - statsBottom) / 2 : null
      updateCenter(x, y)
    }

    const observer = new ResizeObserver(measure)
    observer.observe(frame)
    observer.observe(rightPanels)
    if (statsEl) observer.observe(statsEl)
    window.addEventListener("resize", measure)
    measure()
    return () => {
      observer.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [frameRef])

  return (
    <div className="workspace-page workspace-gutters console-home">
      {failed && (
        <div role="alert" className="workspace-toolbar relative z-15 mt-3 justify-between rounded-md bg-negative/5 px-3 py-2 text-sm text-negative">
          <span>{t("orbitDataUnavailable")}</span>
          <Button variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>{common("retry")}</Button>
        </div>
      )}
      <dl ref={statsRef} className="console-stats">
        {([
          { key: "servers", label: t("servers"), value: number(stats?.total_servers), open: onOpenServers },
          { key: "connected", label: t("sshHosts"), value: number(stats?.connected_servers), open: undefined },
          { key: "sessions", label: t("orbitSessions"), value: number(stats?.active_sessions), open: undefined },
          { key: "today", label: t("orbitTodayCommands"), value: number(stats?.today_executions), open: onOpenTasks },
        ] as const).map((item) => (
          <div key={item.key} data-stat-key={item.key} className="relative">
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

      <div className="console-map-workspace">
        <div
          className="console-globe-stage"
          style={{
            "--globe-center-x": globeCenter.x == null ? "50%" : `${globeCenter.x}px`,
            "--globe-center-y": globeCenter.y == null ? "50%" : `${globeCenter.y}px`,
          } as CSSProperties}
        >
          <Suspense fallback={
            <div className="console-globe" aria-hidden="true">
              <div className="console-globe-loading" />
            </div>
          }>
            <Globe
              distribution={regions}
              selectedCountryCode={country}
              selectedServerId={selectedServerId}
              hoveredServerId={hoveredServerId}
              centerX={globeCenter.x}
              centerY={globeCenter.y}
              onSelectCountry={handleSelectCountry}
              onSelectServer={handleSelectServer}
            />
          </Suspense>
        </div>
        <div ref={rightPanelsRef} className="console-info-panels">
          <DashboardRegionPanel regions={regions} totalServers={stats?.total_servers} country={country} onSelect={handleSelectCountry} />
          <DashboardConnectionRail
            overview={overview}
            inventory={inventory}
            country={country}
            selectedServerId={selectedServerId}
            onSelectServer={handleSelectServer}
            onHoverServer={setHoveredServerId}
            onConnect={onConnect}
            onOpenSftp={onOpenSftp}
          />
        </div>
      </div>
    </div>
  )
}
