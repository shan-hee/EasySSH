import { useCallback } from "react"
import { useTranslation } from "react-i18next"
import { FolderOpen, toast } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { RetentionPanel } from "@easyssh/app/components/settings/retention-panel"
import type { Locale } from "@easyssh/app/i18n"
import { DesktopService } from "../../bindings/github.com/easyssh/easyssh-desktop/internal/app"
import { desktopRetentionAdapter } from "../adapters/desktop-retention"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"

export function DesktopRetentionView({
  locale,
}: {
  locale: Locale
}) {
  const { t } = useTranslation("desktop")

  const handleOpenDataDir = useCallback(() => {
    void DesktopService.OpenDataDir().catch((error) => {
      console.error(t("desktopActionErrorMessage"), error)
      toast.error(t("dataDirOpenFailedMessage"))
    })
  }, [t])

  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent className="workspace-gutters mx-auto w-full max-w-[var(--dashboard-width)] py-5">
        <RetentionPanel
          adapter={desktopRetentionAdapter}
          extraActions={
            <Button type="button" variant="outline" size="sm" onClick={handleOpenDataDir}>
              <FolderOpen className="size-4" />
              {t("openDataDirLabel")}
            </Button>
          }
        />
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}
