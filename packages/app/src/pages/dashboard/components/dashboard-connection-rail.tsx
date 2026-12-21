import { FolderOpen, Terminal } from "lucide-react"
import { useMemo, useState } from "react"
import { useTranslation } from "react-i18next"

import { Button } from "@/components/ui/button"
import { formatRegionName } from "@/lib/region-display"
import type { DashboardOverview } from "@/lib/api/dashboard"

interface ConnectionServer {
  id: string
  name?: string
  host: string
  username: string
  port: number
  connected?: boolean
  countryCode?: string
  region?: string
}

interface ConnectionRailProps {
  overview?: DashboardOverview
  inventory: ConnectionServer[]
  country?: string | null
  selectedServerId?: string | null
  onSelectServer?: (id: string | null, countryCode?: string | null) => void
  onHoverServer?: (id: string | null) => void
  onConnect?: (id: string) => void
  onOpenSftp?: (id: string) => void
}

function mergeServers(overview: DashboardOverview | undefined, inventory: ConnectionServer[]) {
  const merged = new Map<string, ConnectionServer>()
  inventory.forEach(server => merged.set(server.id, server))
  overview?.distribution
    .flatMap(region => region.servers.map(server => ({ ...server, countryCode: region.country_code, region: region.region })))
    .forEach(server => {
      const existing = merged.get(server.id)
      merged.set(server.id, existing
        ? { ...server, ...existing, countryCode: existing.countryCode || server.countryCode, region: existing.region || server.region }
        : server)
    })
  return [...merged.values()]
}

export function DashboardConnectionRail({
  overview,
  inventory,
  country,
  selectedServerId,
  onSelectServer,
  onHoverServer,
  onConnect,
  onOpenSftp,
}: ConnectionRailProps) {
  const { t, i18n } = useTranslation("dashboard")
  const [uncontrolledId, setUncontrolledId] = useState<string | null>(null)
  const activeId = selectedServerId !== undefined ? selectedServerId : uncontrolledId
  const selectServer = (id: string | null, countryCode?: string | null) => {
    if (selectedServerId === undefined) setUncontrolledId(id)
    onSelectServer?.(id, countryCode)
  }
  const allServers = useMemo(() => mergeServers(overview, inventory), [overview, inventory])
  const servers = useMemo(() => country ? allServers.filter(server => server.countryCode === country) : allServers, [allServers, country])
  const selected = servers.find(server => server.id === activeId)
  const title = country ? formatRegionName(country, overview?.distribution.find(region => region.country_code === country)?.region, i18n.language) : t("servers")

  return (
    <aside id="dashboard-region-servers" tabIndex={-1} className="console-connection-rail" aria-label={t("connectionRailLabel")}>
      <div className="console-rail-header">
        <h2 className="console-rail-title">{title}</h2>
        <span className="console-rail-count">{servers.length}</span>
      </div>
      {selected && (
        <div className="console-rail-selection">
          <div className="console-rail-selection-name"><span className={`console-status-dot ${selected.connected ? "is-connected" : "is-disconnected"}`} aria-hidden="true" />{selected.name || selected.host}</div>
          <div className="console-selected-actions">
            {onConnect && <Button size="sm" onClick={() => onConnect(selected.id)}><Terminal />{t("connect")}</Button>}
            {onOpenSftp && <Button size="sm" variant="outline" onClick={() => onOpenSftp(selected.id)}><FolderOpen />SFTP</Button>}
          </div>
        </div>
      )}
      <div className="console-rail-scroll">
        {servers.length === 0 ? <p className="console-rail-empty">{t("noServers")}</p> : servers.map(server => (
          <button
            type="button"
            key={server.id}
            className={`console-rail-server-row ${activeId === server.id ? "is-selected" : ""}`}
            onMouseEnter={() => onHoverServer?.(server.id)}
            onMouseLeave={() => onHoverServer?.(null)}
            onClick={() => selectServer(activeId === server.id ? null : server.id, server.countryCode ?? null)}
          >
            <span className={`console-status-dot ${server.connected ? "is-connected" : "is-disconnected"}`} aria-hidden="true" />
            <span className="console-rail-server-name">{server.name || server.host}</span>
            <span className="console-rail-server-location">{formatRegionName(server.countryCode, server.region, i18n.language)}</span>
            <span className="console-rail-server-status">
              {server.connected ? t("statusConnected") : t("statusDisconnected")}
            </span>
          </button>
        ))}
      </div>
    </aside>
  )
}
