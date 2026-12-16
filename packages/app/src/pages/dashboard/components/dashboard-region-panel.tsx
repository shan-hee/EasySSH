import { lazy, Suspense, useId, useState } from "react"
import { ChevronDown, ChevronUp } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { getCountryCoord } from "@/lib/country-coords"
import type { OverviewRegionCount } from "@/lib/api/dashboard"

const Globe = lazy(() => import("./dashboard-globe").then(module => ({ default: module.DashboardGlobe })))
const PREVIEW_REGIONS = 6

export function DashboardRegionPanel({ regions, totalServers, country, onSelect }: {
  regions: OverviewRegionCount[]
  totalServers?: number
  country: string | null
  onSelect: (code: string | null) => void
}) {
  const { t, i18n } = useTranslation("dashboard")
  const moreId = useId()
  const [expanded, setExpanded] = useState(false)
  const located = regions.reduce((total, item) => total + item.count, 0)
  const noMarker = regions.reduce((total, item) => total + (getCountryCoord(item.country_code) ? 0 : item.count), 0)
  // Both values come from the same (unfiltered) overview snapshot. LAN and
  // missing country codes do not appear in distribution, but count in total.
  const unlocated = totalServers != null && totalServers >= located ? totalServers - located : undefined
  const select = (code: string | null) => {
    if (code && regions.findIndex(item => item.country_code === code) >= PREVIEW_REGIONS) {
      setExpanded(true)
    }
    onSelect(code)
    if (window.matchMedia("(max-width: 63.99rem)").matches) {
      document.getElementById("dashboard-region-servers")?.scrollIntoView({ block: "start" })
    }
  }
  const regionRow = (item: OverviewRegionCount) => (
    <li key={item.country_code}>
      <button
        type="button"
        className="flex min-h-9 w-full items-center gap-2.5 rounded-md px-1.5 py-1 text-left hover:bg-surface-hover aria-pressed:bg-surface-selected aria-pressed:font-medium pointer-coarse:min-h-10"
        aria-pressed={country === item.country_code}
        aria-controls="dashboard-region-servers"
        onClick={() => select(country === item.country_code ? null : item.country_code)}
      >
        <span className="w-6 shrink-0 font-mono text-xs text-muted-foreground">{item.country_code}</span>
        <span className="min-w-0 flex-1 truncate" title={item.region}>{item.region || item.country_code}</span>
        <span className="tabular-nums">{item.count.toLocaleString(i18n.language)}</span>
      </button>
    </li>
  )

  return (
    <section aria-labelledby="console-regions" className="min-w-0">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 id="console-regions" className="workspace-section-heading">{t("distribution")}</h2>
        {regions.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">{t("regionCount", { count: regions.length })}</span>
        )}
      </div>
      <div className="console-region-content mt-2">
        <Suspense fallback={<div aria-hidden="true" className="console-globe" />}>
          <Globe distribution={regions} selectedCountryCode={country} onSelectCountry={select} />
        </Suspense>
        <div className="min-w-0 space-y-2">
          {regions.length > 0 && (
            <ul className="space-y-0.5">
              {regions.slice(0, PREVIEW_REGIONS).map(regionRow)}
            </ul>
          )}
          {regions.length > PREVIEW_REGIONS && (
            <>
              <Button
                type="button"
                className="px-1.5 text-muted-foreground hover:text-foreground pointer-coarse:min-h-10"
                variant="ghost"
                size="sm"
                aria-expanded={expanded}
                aria-controls={moreId}
                onClick={() => setExpanded(value => !value)}
              >
                {expanded ? <ChevronUp /> : <ChevronDown />}
                {expanded ? t("showFewerRegions") : t("showMoreRegions", { count: regions.length - PREVIEW_REGIONS })}
              </Button>
              <ul id={moreId} hidden={!expanded} className="space-y-0.5">
                {expanded && regions.slice(PREVIEW_REGIONS).map(regionRow)}
              </ul>
            </>
          )}
          {totalServers != null && (
            <div className="space-y-1 px-1.5 text-xs leading-relaxed text-muted-foreground">
              {unlocated != null && totalServers > 0 && (
                <p className="tabular-nums">{t("distributionCoverage", {
                  located: located.toLocaleString(i18n.language),
                  total: totalServers.toLocaleString(i18n.language),
                })}</p>
              )}
              {unlocated != null && unlocated > 0 ? (
                <p>{t("unlocatedHosts", { count: unlocated })}</p>
              ) : regions.length === 0 ? (
                <p>{t("noLocatedHosts")}</p>
              ) : null}
              {noMarker > 0 && <p>{t("regionsWithoutMarkers", { count: noMarker })}</p>}
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
