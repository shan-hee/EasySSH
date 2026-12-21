import { SyncPanel } from "@easyssh/app/components/settings/sync-panel"
import type { Locale } from "@easyssh/app/i18n"
import { desktopSyncAdapter } from "../adapters/desktop-sync"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"

export function DesktopSyncView({ locale }: {
  locale: Locale
}) {
  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent>
        <div className="workspace-gutters mx-auto w-full min-w-0 max-w-[var(--reading-width)] py-5"><SyncPanel adapter={desktopSyncAdapter} desktopMode /></div>
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}
