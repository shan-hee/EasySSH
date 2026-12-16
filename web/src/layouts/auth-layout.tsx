import { Outlet } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ThemeMenu } from "@easyssh/app/components/theme-menu"
import { Button } from "@easyssh/app/components/ui/button"
import { useSystemConfig } from "@easyssh/app/contexts/system-config-context"
import { DEFAULT_BRAND_LOGO, DEFAULT_BRAND_NAME } from "@easyssh/app/lib/brand"
import { AuthPageFooter } from "../components/auth-page-footer"
import { AuthI18nProvider } from "../providers/auth-i18n-provider"

function Entry() {
  const { config, error, isLoading, authStatus, refreshConfig } = useSystemConfig()
  const { t, i18n } = useTranslation("common")
  const { t: labels } = useTranslation("headerActions")
  const next = i18n.language === "zh-CN" ? "en-US" : "zh-CN"
  const changeLocale = () => {
    try { localStorage.setItem("user-language", next) } catch { /* current visit only */ }
    void i18n.changeLanguage(next)
  }

  return (
    <main className="flex min-h-dvh flex-col bg-background px-[var(--workspace-gutter)]">
      <header className="flex min-h-[var(--header-height)] items-center gap-2 border-b">
        <img className="size-7 object-contain" src={config?.system_logo || DEFAULT_BRAND_LOGO} alt="" />
        <span className="min-w-0 flex-1 truncate font-semibold">{config?.system_name || DEFAULT_BRAND_NAME}</span>
        <Button variant="ghost" size="sm" onClick={changeLocale} title={labels("languageTooltip")}>
          {labels(next === "zh-CN" ? "languageZhCN" : "languageEnUS")}
        </Button>
        <ThemeMenu />
      </header>
      <div className="mx-auto flex w-full max-w-sm flex-1 flex-col justify-center py-10">
        {error && !authStatus ? (
          <section role="alert" className="space-y-4 text-sm">
            <p>{t("authStatusUnavailable")}</p>
            <Button disabled={isLoading} onClick={() => void refreshConfig().catch(() => undefined)}>{t("retry")}</Button>
          </section>
        ) : <Outlet />}
      </div>
      <AuthPageFooter />
    </main>
  )
}

export default function AuthLayout() {
  return <AuthI18nProvider><Entry /></AuthI18nProvider>
}
