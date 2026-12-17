import { RollingNumber } from "@/components/motion/rolling-number"
import { lazy, Suspense, useId, useLayoutEffect, useRef, useState } from "react"
import { ChevronDown } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { ListScroll } from "@/components/ui/scroll-area"
import { getCountryCoord } from "@/lib/country-coords"
import { formatRegionName } from "@/lib/region-display"
import type { OverviewRegionCount } from "@/lib/api/dashboard"

const Globe = lazy(() => import("./dashboard-globe").then(module => ({ default: module.DashboardGlobe })))
const COMPACT_REGION_COUNT = 8
// A full-height disclosure for one or two rows would barely save any space.
const MIN_HIDDEN_REGIONS = 3

export function DashboardRegionPanel({ regions, totalServers, country, onSelect }: {
  regions: OverviewRegionCount[]
  totalServers?: number
  country: string | null
  onSelect: (code: string | null) => void
}) {
  const { t, i18n } = useTranslation("dashboard")
  const listId = useId()
  const firstExtra = useRef<HTMLButtonElement>(null)
  const focusFirstExtra = useRef(false)
  const [expanded, setExpanded] = useState(false)
  const collapsible = regions.length - COMPACT_REGION_COUNT >= MIN_HIDDEN_REGIONS
  const visible = collapsible && !expanded ? regions.slice(0, COMPACT_REGION_COUNT) : regions
  const maxCount = Math.max(1, ...regions.map(item => item.count))
  const assigned = regions.reduce((total, item) => total + item.count, 0)
  // Total and distribution are taken from the same, unfiltered overview snapshot.
  const unlocated = totalServers != null && totalServers >= assigned ? totalServers - assigned : 0
  const select = (code: string | null, keyboard = false) => {
    if (collapsible && code && regions.findIndex(item => item.country_code === code) >= COMPACT_REGION_COUNT) {
      setExpanded(true)
    }
    onSelect(code)
    if (window.matchMedia("(max-width: 63.99rem)").matches) {
      const results = document.getElementById("dashboard-region-servers")
      results?.scrollIntoView({ block: "start" })
      if (keyboard) results?.focus({ preventScroll: true })
    }
  }

  useLayoutEffect(() => {
    if (expanded && focusFirstExtra.current) {
      focusFirstExtra.current = false
      firstExtra.current?.focus()
    }
  }, [expanded])

  return (
    <section aria-labelledby="console-regions" className="console-distribution min-w-0">
      <div className="console-section-toolbar">
        <h2 id="console-regions" className="workspace-section-heading">{t("distribution")}</h2>
        {regions.length > 0 && (
          <span className="text-xs tabular-nums text-muted-foreground">{t("regionCount", { count: regions.length })}</span>
        )}
      </div>
      <div className="console-region-content">
        {totalServers == null ? <div aria-hidden="true" className="console-globe" /> : (
          <Suspense fallback={<div aria-hidden="true" className="console-globe" />}>
            <Globe distribution={regions} selectedCountryCode={country} onSelectCountry={select} />
          </Suspense>
        )}

        <ListScroll outside className="console-regions">
          <ul id={listId}>
            {visible.map((item, index) => {
              const label = formatRegionName(item.country_code, item.region, i18n.language)
              const hint = getCountryCoord(item.country_code) ? label : `${label} · ${t("regionWithoutMarker")}`
              const ratio = Math.max(12, Math.round((item.count / maxCount) * 100))
              return (
                <li key={item.country_code}>
                  <button
                    type="button"
                    ref={index === COMPACT_REGION_COUNT ? firstExtra : undefined}
                    className="console-region-row w-full cursor-pointer rounded-md text-left transition-colors hover:bg-surface-hover aria-pressed:bg-surface-selected aria-pressed:font-medium"
                    aria-pressed={country === item.country_code}
                    aria-controls="dashboard-region-servers"
                    aria-label={`${hint} · ${item.count.toLocaleString(i18n.language)}`}
                    onClick={event => select(country === item.country_code ? null : item.country_code, event.detail === 0)}
                  >
                    <span className="font-mono text-xs text-muted-foreground" aria-hidden="true">{item.country_code}</span>
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 flex-1 truncate" title={hint}>{label}</span>
                      <span aria-hidden="true" className="hidden h-1 w-10 shrink-0 overflow-hidden rounded-full bg-muted sm:block">
                        <span className="block h-full rounded-full bg-foreground/30" style={{ width: `${ratio}%` }} />
                      </span>
                    </span>
                    <span className="text-end tabular-nums"><RollingNumber value={item.count.toLocaleString(i18n.language)} /></span>
                  </button>
                </li>
              )
            })}
            {unlocated > 0 && (
              <li className="console-region-row text-muted-foreground">
                <span aria-hidden="true" className="text-xs">—</span>
                <span>{t("unlocatedRegion")}</span>
                <span className="text-end tabular-nums"><RollingNumber value={unlocated.toLocaleString(i18n.language)} /></span>
              </li>
            )}
          </ul>

          {collapsible && (
            <Button
              type="button"
              className="mt-0.5 px-1.5 text-muted-foreground hover:text-foreground"
              variant="ghost"
              size="sm"
              aria-expanded={expanded}
              aria-controls={listId}
              onClick={event => {
                focusFirstExtra.current = !expanded && event.detail === 0
                setExpanded(value => !value)
              }}
            >
              <ChevronDown className={expanded ? "rotate-180" : ""} />
              {expanded ? t("showFewerRegions") : t("showMoreRegions", { count: regions.length - COMPACT_REGION_COUNT })}
            </Button>
          )}
          {totalServers != null && !regions.length && !unlocated && (
            <p className="px-1.5 text-sm text-muted-foreground">{t("noLocatedHosts")}</p>
          )}
        </ListScroll>
      </div>
    </section>
  )
}
