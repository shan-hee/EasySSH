import { useTranslation } from "react-i18next"
import { FolderOpen, MapPin, MapPinOff, Network, Terminal, X } from "lucide-react"

import { RollingNumber } from "@/components/motion/rolling-number"
import { RegionFlag } from "@/components/region-flag"
import { Button } from "@/components/ui/button"
import { ListScroll } from "@/components/ui/scroll-area"
import type { DashboardDeploymentLocation } from "@/lib/api/dashboard"
import { getServerIdentity } from "@/lib/server-utils"
import { regionName, type DirectoryServer } from "./dashboard-data"

interface Region {
  code: string
  name?: string
  count: number
}

export function DeploymentLocationControl({ location, onStartPicking, onReset }: {
  location?: DashboardDeploymentLocation
  onStartPicking: () => void
  onReset?: () => void
}) {
  const { t } = useTranslation("dashboard")
  const locationLabel = [location?.city, location?.region, location?.country_code].filter(Boolean).join(" · ") || t("deploymentLocationUnavailable")
  const manuallyAdjusted = location?.mode === "manual"
  return (
    <div className="space-y-1.5">
      <div className="flex min-w-0 items-center gap-2 rounded-md bg-muted/40 px-2 py-1.5" title={t("deploymentOriginHint")}>
        <MapPin className="size-3.5 shrink-0 text-muted-foreground" />
        <span className="min-w-0 flex-1 truncate">EasySSH · {locationLabel}</span>
        <span className="shrink-0 text-[10px] text-muted-foreground">{t(manuallyAdjusted ? "manualLocated" : "autoLocated")}</span>
      </div>
      <div className="flex items-center justify-between gap-2 px-1 text-[11px]">
        <button type="button" className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={onStartPicking}>
          {t(manuallyAdjusted ? "adjustDeploymentLocation" : "deploymentLocationWrong")}
        </button>
        {manuallyAdjusted && onReset && <button type="button" className="text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
          onClick={onReset}>{t("restoreAutoLocation")}</button>}
      </div>
    </div>
  )
}

export function DashboardRegionPanel({ regions, country, onSelect, deploymentLocation, onStartLocationPicking, onResetDeploymentLocation }: {
  regions: Region[]
  country: string | null
  onSelect: (code: string | null) => void
  deploymentLocation?: DashboardDeploymentLocation
  onStartLocationPicking: () => void
  onResetDeploymentLocation: () => void
}) {
  const { t, i18n } = useTranslation("dashboard")
  const maxCount = Math.max(1, ...regions.map(item => item.count))
  return (
    <section className="console-distribution">
      <h2 className="flex h-8 shrink-0 items-center text-sm font-semibold">{t("distribution")}</h2>
      <DeploymentLocationControl location={deploymentLocation} onStartPicking={onStartLocationPicking} onReset={onResetDeploymentLocation} />
      <ListScroll outside className="console-regions">
        {!regions.length && <p className="console-empty">{t("noLocatedHosts")}</p>}
        {regions.map(({ code, name, count }) => {
          const label = regionName(code, name, i18n.language, t("unlocatedRegion"))
          const special = code === "LAN" || code === "unknown"
          return (
            <button key={code} type="button" className="console-region-row w-full cursor-pointer rounded-md text-left transition-colors hover:bg-surface-hover aria-pressed:bg-surface-selected"
              aria-pressed={country === code} aria-controls="dashboard-region-servers"
              aria-label={t("orbitInteractiveLocationLabel", { region: label, count })} title={label}
              onClick={event => {
                onSelect(code === country ? null : code)
                if (window.matchMedia("(max-width: 39.99rem)").matches) {
                  const results = document.getElementById("dashboard-region-servers")
                  results?.scrollIntoView({ block: "start" })
                  if (!event.detail) results?.focus({ preventScroll: true })
                }
              }}>
              <span className="console-region-identity" aria-hidden>
                {special ? <>
                  {code === "LAN" ? <Network className="size-3.5" /> : <MapPinOff className="size-3.5" />}
                  <span className="truncate text-xs">{label}</span>
                </> : <>
                  <RegionFlag code={code} />
                  <span className="font-mono text-xs text-muted-foreground">{code}</span>
                </>}
              </span>
              <span aria-hidden className="h-1 overflow-hidden rounded-full bg-muted">
                <span className="block h-full rounded-full bg-foreground/30" style={{ width: `${Math.max(4, 100 * count / maxCount)}%` }} />
              </span>
              <span className="text-end tabular-nums"><RollingNumber value={count.toLocaleString(i18n.language)} /></span>
            </button>
          )
        })}
      </ListScroll>
    </section>
  )
}

export function ServerContext({ server, route, deploymentLocation, onClose, onConnect, onOpenSftp, onStartLocationPicking, onResetDeploymentLocation }: {
  server: DirectoryServer
  route: (DirectoryServer | null)[]
  deploymentLocation?: DashboardDeploymentLocation
  onClose: () => void
  onConnect?: (id: string) => void
  onOpenSftp?: (id: string) => void
  onStartLocationPicking: () => void
  onResetDeploymentLocation: () => void
}) {
  const { t, i18n } = useTranslation("dashboard")
  const { label, address, hasDistinctName } = getServerIdentity(server)
  const last = server.last_connected && Number.isFinite(Date.parse(server.last_connected))
    ? new Date(server.last_connected).toLocaleString(i18n.language) : "—"
  const path = route.map((host, index) => host ? host.name || host.host : index ? t("missingJump") : "EasySSH").join(" → ")
  return (
    <section className="console-distribution">
      <div className="flex h-8 shrink-0 items-center justify-between gap-2">
        <h2 className="truncate text-sm font-semibold" title={label}>{label}</h2>
        <Button type="button" size="icon-sm" variant="ghost" className="size-6" aria-label={t("closeHost")}
          title={t("closeHost")} onClick={onClose}><X /></Button>
      </div>
      <ListScroll outside className="min-h-0" key={server.id} contentClassName="space-y-2 py-1 text-xs">
        {hasDistinctName && <p className="font-mono break-all select-text">{address}</p>}
        <p className="text-muted-foreground [overflow-wrap:anywhere]">
          {[server.os, server.group, server.connected && t("statusConnected")].filter(Boolean).join(" · ")}
        </p>
        <p className="tabular-nums"><span className="text-muted-foreground">{t("lastConnected")} </span>{last}</p>
        <DeploymentLocationControl location={deploymentLocation} onStartPicking={onStartLocationPicking} onReset={onResetDeploymentLocation} />
        {!!path && <p aria-label={t("connectionRoutes")} title={t("routeHint")} className="leading-5 [overflow-wrap:anywhere]">{path}</p>}
      </ListScroll>
      <div className="flex shrink-0 flex-wrap gap-2 pt-2">
        {onConnect && <Button size="sm" onClick={() => onConnect(server.id)}><Terminal />{t("connect")}</Button>}
        {onOpenSftp && <Button size="sm" variant="outline" onClick={() => onOpenSftp(server.id)}><FolderOpen />SFTP</Button>}
      </div>
    </section>
  )
}
