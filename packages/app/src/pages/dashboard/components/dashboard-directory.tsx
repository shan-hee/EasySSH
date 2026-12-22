import { lazy, Suspense, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties } from "react"
import { useTranslation } from "react-i18next"
import { RollingNumber } from "@/components/motion/rolling-number"
import { Button } from "@/components/ui/button"
import type { DashboardOverview, DashboardDeploymentLocation } from "@/lib/api/dashboard"
import { DashboardRegionPanel, ServerContext } from "./dashboard-region-panel"
import { DashboardConnectionRail } from "./dashboard-connection-rail"
import { DashboardActivity, type ActivityProps } from "./dashboard-activity"
import { connectionRoute, directoryIndex, regionCode, shortTime, type ServerView, type Trend } from "./dashboard-data"
import "../overview-page.css"

const Globe = lazy(() => import("./dashboard-globe").then(module => ({ default: module.DashboardGlobe })))

interface DirectoryProps extends ActivityProps {
  overview?: DashboardOverview
  saving: boolean
  onFavorite: (id: string, favorite: boolean) => void
  trend?: Trend
  loading: boolean
  refreshing: boolean
  failed: boolean
  onRefresh: () => void
  onConnect?: (id: string) => void
  onOpenServers?: () => void
  onOpenTasks?: () => void
  onOpenSftp?: (id: string) => void
  onDeploymentLocation: (location: {
    mode: "auto" | "manual"
    latitude?: number
    longitude?: number
    country_code?: string
  }) => void
}

function ExecutionTrend({ trend }: { trend: Trend }) {
  const { t } = useTranslation("dashboard")
  const peak = Math.max(...trend.map(row => row.started))
  const hours = Math.max(24, ...trend.map(row => (row.hour ?? 0) + 1))
  if (!peak) return null
  return (
    <svg viewBox="0 0 96 24" className="h-5 w-20 max-w-full" role="img" aria-label={t("executionTrend")}>
      {trend.map((row, index) => {
        const height = row.started ? 2 + 20 * row.started / peak : 1
        return <rect key={index} x={(row.hour ?? index) * 96 / hours} y={23 - height}
          width="2.5" height={height} rx="1" fill="currentColor" opacity={row.started ? .8 : .25}>
          <title>{row.label} · {row.started}</title>
        </rect>
      })}
    </svg>
  )
}

export function DashboardDirectory({
  overview, saving, onFavorite, trend, schedules, activities, issues, activityFailed,
  loading, failed, refreshing, onRefresh, onConnect, onOpenServers, onOpenTasks, onOpenSchedules, logsAllowed,
  onOpenSftp, onDeploymentLocation,
}: DirectoryProps) {
  const frameRef = useRef<HTMLDivElement>(null)
  const { t, i18n } = useTranslation("dashboard")
  const { t: common } = useTranslation("common")
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const [query, setQuery] = useState("")
  const [view, setView] = useState<ServerView>("allHosts")
  const [country, setCountry] = useState<string | null>(null)
  const [selectedServerId, setSelectedServerId] = useState<string | null>(null)
  const [deploymentLocationPicking, setDeploymentLocationPicking] = useState(false)
  const hoveredServerId = useRef<string | null>(null)
  const setHoveredServerId = (id: string | null) => { hoveredServerId.current = id }
  const [globeCenter, setGlobeCenter] = useState<{ x: number | null; y: number | null }>({ x: null, y: null })
  const statsRef = useRef<HTMLDListElement>(null)
  const rightPanelsRef = useRef<HTMLDivElement>(null)
  const number = (value?: number) => value == null ? "—" : value.toLocaleString(i18n.language)
  const hosts = useMemo(() => directoryIndex(overview), [overview])
  const favorites = useMemo(() => new Set([...hosts.values()].filter(s => s.favorite).map(s => s.id)), [hosts])
  const regions = useMemo(() => (overview?.distribution ?? []).filter(item => /^[A-Z]{2}$/.test(item.country_code)), [overview?.distribution])
  const groups = useMemo(() => {
    const counts = new Map<string, { code: string; name?: string; count: number }>()
    for (const host of hosts.values()) {
      const code = regionCode(host)
      const item = counts.get(code)
      if (item) item.count++
      else counts.set(code, { code, name: host.region, count: 1 })
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.code.localeCompare(b.code))
  }, [hosts])
  const stats = overview?.stats
  const selected = selectedServerId ? hosts.get(selectedServerId) : undefined
  const origin = hosts.get(overview?.deployment_server_id ?? "")
  const route = useMemo(() => selected ? connectionRoute(selected, hosts, origin) : [],
    [selected, hosts, origin])
  const routeIds = useMemo(() => route.map(host => host?.id ?? null), [route])
  const upcoming = useMemo(() => schedules?.filter(task => task.next_run_at && Date.parse(task.next_run_at) > now)
    .sort((a, b) => Date.parse(a.next_run_at!) - Date.parse(b.next_run_at!)), [schedules, now])
  const next = upcoming?.[0]?.next_run_at

  const selectHost = (id: string | null) => {
    setSelectedServerId(id)
    setHoveredServerId(null)
    if (id && window.matchMedia("(max-width: 39.99rem)").matches) {
      rightPanelsRef.current?.scrollIntoView({ block: "start" })
    }
  }
  const selectCountry = (code: string | null) => {
    selectHost(null)
    setCountry(code)
  }
  const selectDeploymentLocation = (location: { latitude: number; longitude: number; country_code?: string }) => {
    setDeploymentLocationPicking(false)
    onDeploymentLocation({ mode: "manual", ...location })
  }
  const revealHost = (id: string | null) => {
    selectHost(id)
    if (!id) return
    const server = hosts.get(id)
    if (server && country && regionCode(server) !== country) setCountry(null)
    setQuery("")
    setView("allHosts")
  }
  useEffect(() => {
    if (loading || failed) return
    if (country && !groups.some(item => item.code === country)) setCountry(null)
    if (selectedServerId && (!selected || (view === "activeHosts" && !selected.connected) || (view === "favorites" && !selected.favorite) ||
      (country && regionCode(selected) !== country))) setSelectedServerId(null)
  }, [country, failed, groups, loading, selected, selectedServerId, view])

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

  const metrics = [
    { key: "servers", label: t("servers"), value: number(stats?.total_servers), open: onOpenServers,
      detail: stats && t("regionCount", { count: regions.length }) },
    { key: "sessions", label: t("orbitSessions"), value: number(stats?.active_sessions),
      open: () => { selectCountry(null); setQuery(""); setView("activeHosts") },
      detail: stats && <>{t("sshHosts")} <RollingNumber value={number(stats.connected_servers)} /></> },
    { key: "today", label: t("orbitTodayCommands"), value: number(stats?.today_executions), open: onOpenTasks,
      detail: trend?.length ? <ExecutionTrend trend={trend} /> : null },
    { key: "schedules", label: t("enabledSchedules"), value: number(schedules?.length), open: onOpenSchedules,
      detail: next && <time dateTime={next} title={new Date(next).toLocaleString(i18n.language)}>
        {t("nextRun", { time: shortTime(next, i18n.language, now) })}
      </time> },
  ]

  return (
    <div className="workspace-frame-inset">
      <div ref={frameRef} className="workspace-frame console-frame scrollbar-custom min-h-0 flex-1">
        <div className="workspace-page workspace-gutters console-home">
          {failed && (
            <div role="alert" className="workspace-toolbar relative z-15 justify-between rounded-md bg-negative/5 px-3 py-1 text-sm text-negative">
              <span>{t("orbitDataUnavailable")}</span>
              <Button variant="outline" size="sm" disabled={refreshing} onClick={onRefresh}>{common("retry")}</Button>
            </div>
          )}
          <dl ref={statsRef} className="console-stats">
            {metrics.map(item => (
              <div key={item.key} className="relative">
                <dt>{item.label}</dt>
                <dd>
                  {item.open ? (
                    <button type="button" onClick={item.open} aria-label={`${item.label} ${item.value}`}
                      className="cursor-pointer rounded-md hover:bg-surface-hover">
                      <RollingNumber value={item.value} />
                    </button>
                  ) : <RollingNumber value={item.value} />}
                  <span className="console-stat-detail">{item.detail}</span>
                </dd>
              </div>
            ))}
          </dl>
          <div className="console-map-workspace">
            <div className="console-globe-stage" style={{
              "--globe-center-x": globeCenter.x == null ? "50%" : `${globeCenter.x}px`,
              "--globe-center-y": globeCenter.y == null ? "50%" : `${globeCenter.y}px`,
            } as CSSProperties}>
              {deploymentLocationPicking && <div className="console-deployment-picker" role="status">
                <span>{t("pickDeploymentLocation")}</span>
                <Button type="button" size="sm" variant="ghost" onClick={() => setDeploymentLocationPicking(false)}>
                  {t("cancelDeploymentLocation")}
                </Button>
              </div>}
              <Suspense fallback={<div className="console-globe" aria-hidden><div className="console-globe-loading" /></div>}>
                <Globe distribution={regions} routeIds={routeIds} selectedCountryCode={country}
                  selectedServerId={selected?.id} hoveredExternalRef={hoveredServerId}
                  centerX={globeCenter.x} centerY={globeCenter.y}
                  deploymentLocation={overview?.deployment_location as DashboardDeploymentLocation | undefined}
                  deploymentLocationPicking={deploymentLocationPicking}
                  onSelectDeploymentLocation={selectDeploymentLocation}
                  onSelectCountry={selectCountry} onSelectServer={revealHost} />
              </Suspense>
            </div>
            <div ref={rightPanelsRef} className="console-info-panels">
              <div className="console-insights">
                {selected ? (
                  <ServerContext server={selected} route={route}
                    onClose={() => selectHost(null)}
                    onConnect={onConnect} onOpenSftp={onOpenSftp}
                    deploymentLocation={overview?.deployment_location}
                    onStartLocationPicking={() => setDeploymentLocationPicking(true)}
                    onResetDeploymentLocation={() => onDeploymentLocation({ mode: "auto" })} />
                ) : (
                  <DashboardRegionPanel regions={groups} country={country} onSelect={selectCountry}
                    deploymentLocation={overview?.deployment_location}
                    onStartLocationPicking={() => setDeploymentLocationPicking(true)}
                    onResetDeploymentLocation={() => onDeploymentLocation({ mode: "auto" })} />
                )}
                <Suspense fallback={null}>
                  <DashboardActivity activities={activities} schedules={upcoming} issues={issues} activityFailed={activityFailed} hosts={hosts}
                    onOpenSchedules={onOpenSchedules} logsAllowed={logsAllowed} onHover={setHoveredServerId}
                    onSelect={revealHost} now={now} failed={failed} />
                </Suspense>
              </div>
              <DashboardConnectionRail hosts={hosts} country={country} selectedId={selected?.id}
                loading={loading} failed={failed} saving={saving} favorites={favorites} view={view} query={query} now={now}
                onView={value => { selectHost(null); setView(value) }}
                onQuery={value => { selectHost(null); setQuery(value) }}
                onClearRegion={() => selectCountry(null)} onSelect={selectHost} onHover={setHoveredServerId}
                onFavorite={id => onFavorite(id, !favorites.has(id))} />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
