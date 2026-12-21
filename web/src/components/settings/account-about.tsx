import { useTranslation } from "react-i18next"
import { Copy, ExternalLink, Loader2, RefreshCw } from "lucide-react"
import { Button } from "@easyssh/app/components/ui/button"
import { useSystemConfig } from "@easyssh/app/contexts/system-config-context"
import { useUpdateCheck } from "@easyssh/app/hooks/use-update-check"
import { appVersion, getCurrentYear } from "../../lib/app-metadata"
import { DEFAULT_BRAND_LOGO, DEFAULT_BRAND_NAME } from "@easyssh/app/lib/brand"

export function AccountAbout() {
  const { t } = useTranslation("accountSettings")
  const { t: tUpdate } = useTranslation("headerActions")
  const { config } = useSystemConfig()
  const { checking, lastResult: result, checkForUpdates, copyUpgradeCommand } = useUpdateCheck(tUpdate, { auto: false })
  const name = config?.system_name || DEFAULT_BRAND_NAME
  return (
    <div className="py-1">
      <div className="space-y-6">
        <div className="flex items-center gap-4">
          <img src={config?.system_logo || DEFAULT_BRAND_LOGO} alt={name} className="size-12 object-contain" />
          <div className="space-y-1">
            <h4 className="break-all text-lg font-semibold">{name}</h4>
            <p className="text-sm text-muted-foreground">{appVersion}</p>
          </div>
        </div>
        <section className="space-y-3 border-t pt-6" aria-labelledby="about-update-title">
          <h4 id="about-update-title" className="text-sm font-medium">{t("aboutUpdateTitle")}</h4>
          <p className="text-sm leading-relaxed text-muted-foreground" role="status">
            {t(checking ? "aboutUpdateCheckingDescription" : result?.has_update ? "aboutUpdateAvailableDescription" : result ? "aboutUpdateLatestDescription" : "aboutUpdateIdleDescription", { version: result?.has_update ? result.latest_version : result?.current_version || appVersion })}
          </p>
          <Button variant="outline" disabled={checking} onClick={() => void checkForUpdates()}>
            {checking ? <Loader2 className="animate-spin" /> : <RefreshCw />}
            {t("aboutUpdateCheckButton")}
          </Button>
          {result?.has_update && (
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" onClick={() => void copyUpgradeCommand()}><Copy />{t("aboutUpdateCopyCommandButton")}</Button>
              {result.release_url && <Button variant="outline" onClick={() => window.open(result.release_url, "_blank", "noopener,noreferrer")}><ExternalLink />{t("aboutUpdateViewReleaseButton")}</Button>}
            </div>
          )}
        </section>
        <p className="text-xs leading-relaxed text-muted-foreground">{t("aboutFooterCopyright", { name, year: getCurrentYear() })}</p>
      </div>
    </div>
  )
}
