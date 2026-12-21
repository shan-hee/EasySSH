import { Outlet } from "react-router-dom"
import { lazy, Suspense } from "react"
import { useTranslation } from "react-i18next"
import { useTheme } from "@easyssh/app/components/theme-provider"
import { ThemeMenu } from "@easyssh/app/components/theme-menu"
import { Button } from "@easyssh/app/components/ui/button"
import { useSystemConfig } from "@easyssh/app/contexts/system-config-context"
import { DEFAULT_BRAND_LOGO, DEFAULT_BRAND_NAME } from "@easyssh/app/lib/brand"
import { AuthPageFooter } from "../components/auth-page-footer"
import { AuthI18nProvider } from "../providers/auth-i18n-provider"

const LightRays = lazy(() => import("../components/LightRays"))

function Entry() {
  const { resolvedTheme } = useTheme()
  const { config, error, isLoading, authStatus, refreshAuthStatus } = useSystemConfig()
  const { t, i18n } = useTranslation("common")
  const { t: labels } = useTranslation("headerActions")
  const next = i18n.language === "zh-CN" ? "en-US" : "zh-CN"
  const changeLocale = () => {
    try { localStorage.setItem("user-language", next) } catch { /* current visit only */ }
    void i18n.changeLanguage(next)
  }

  return (
    <main className="relative isolate flex min-h-dvh flex-col overflow-hidden bg-background px-[var(--workspace-gutter)]">
      <div className="pointer-events-none absolute inset-0 z-0" aria-hidden="true">
        <Suspense fallback={null}><LightRays
          raysOrigin="top-center"
          raysColor={resolvedTheme === "light" ? "#3b82f6" : "#ffffff"}
          raysSpeed={1}
          lightSpread={0.3}
          rayLength={3}
          fadeDistance={2}
          saturation={1}
          followMouse
          mouseInfluence={0.1}
          noiseAmount={0}
          distortion={0}
          pulsating={false}
          className={resolvedTheme === "light" ? "opacity-30" : "opacity-60"}
        /></Suspense>
      </div>
      <header className="relative z-10 flex min-h-[var(--header-height)] items-center gap-2">
        <img className="size-7 object-contain" src={config?.system_logo || DEFAULT_BRAND_LOGO} alt="" />
        <span className="min-w-0 flex-1 truncate font-semibold">{config?.system_name || DEFAULT_BRAND_NAME}</span>
        <Button variant="ghost" size="sm" onClick={changeLocale} title={labels("languageTooltip")}>
          {labels(next === "zh-CN" ? "languageZhCN" : "languageEnUS")}
        </Button>
        <ThemeMenu />
      </header>
      <div className="relative z-10 mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
        {error && !authStatus ? (
          <section role="alert" className="space-y-4 text-sm">
            <p>{t("authStatusUnavailable")}</p>
            <Button disabled={isLoading} onClick={() => void refreshAuthStatus().catch(() => undefined)}>{t("retry")}</Button>
          </section>
        ) : <Outlet />}
      </div>
      <div className="relative z-10"><AuthPageFooter /></div>
    </main>
  )
}

export default function AuthLayout() {
  return <AuthI18nProvider><Entry /></AuthI18nProvider>
}
