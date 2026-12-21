import { useTranslation } from "react-i18next"
import {
  DEFAULT_SYSTEM_CONFIG,
  useSystemConfig,
} from "@easyssh/app/contexts/system-config-context"
import { appVersion, getCurrentYear } from "../lib/app-metadata"

export function AuthPageFooter() {
  const { config } = useSystemConfig()
  const { t } = useTranslation("auth")
  const systemName = config?.system_name?.trim() || DEFAULT_SYSTEM_CONFIG.system_name
  const items = [
    systemName,
    appVersion ? `v${appVersion}` : null,
    t("authFooterCopyright", { year: getCurrentYear() }),
  ].filter((item): item is string => Boolean(item))

  return (
    <footer className="py-5 text-center text-xs leading-5 text-muted-foreground">
      {items.join(" · ")}
    </footer>
  )
}
