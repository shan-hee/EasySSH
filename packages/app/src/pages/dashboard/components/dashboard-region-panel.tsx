import { lazy, Suspense } from "react"
import { useTranslation } from "react-i18next"
import type { OverviewRegionCount } from "@/lib/api/dashboard"

const Globe = lazy(() => import("./dashboard-globe").then(module => ({ default: module.DashboardGlobe })))

export function DashboardRegionPanel({ regions, country, onSelect }: {
  regions: OverviewRegionCount[]
  country: string | null
  onSelect: (code: string | null) => void
}) {
  const { t } = useTranslation("dashboard")
  const select = (code: string | null) => {
    onSelect(code)
    if (window.matchMedia("(max-width: 63.99rem)").matches) {
      document.getElementById("dashboard-region-servers")?.scrollIntoView({ block: "start" })
    }
  }
  return (
    <section aria-labelledby="console-regions" className="min-w-0">
      <div className="flex items-baseline justify-between gap-2">
        <h2 id="console-regions" className="workspace-section-heading">{t("distribution")}</h2>
        <span className="text-xs tabular-nums text-muted-foreground">{t("regionCount", { count: regions.length })}</span>
      </div>
      <div className="console-region-content">
        <Suspense fallback={<div aria-hidden="true" className="console-globe" />}>
          <Globe distribution={regions} selectedCountryCode={country} onSelectCountry={select} />
        </Suspense>
        {regions.length === 0 ? <p className="text-center text-xs text-muted-foreground">{t("noLocatedHosts")}</p> : (
          <ul className="max-h-56 divide-y overflow-y-auto overscroll-contain border-t scrollbar-custom">
            {regions.map(item => (
              <li key={item.country_code}>
                <button
                  type="button"
                  className="flex min-h-10 w-full items-center gap-3 rounded-md px-2 py-1 text-left hover:bg-muted aria-pressed:bg-accent"
                  aria-pressed={country === item.country_code}
                  aria-controls="dashboard-region-servers"
                  onClick={() => select(country === item.country_code ? null : item.country_code)}
                >
                  <span className="w-6 font-mono text-xs text-muted-foreground">{item.country_code}</span>
                  <span className="min-w-0 flex-1 truncate" title={item.region}>{item.region || item.country_code}</span>
                  <span className="tabular-nums">{item.count}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
    </section>
  )
}
