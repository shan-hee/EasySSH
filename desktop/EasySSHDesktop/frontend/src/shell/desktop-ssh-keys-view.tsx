import { AccountSSHKeys } from "@easyssh/app/components/settings/account-ssh-keys"
import type { Locale } from "@easyssh/app/i18n"
import { desktopSSHKeyApi } from "../adapters/desktop-server-api"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"

export function DesktopSSHKeysView({ locale }: {
  locale: Locale
}) {
  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent>
        <div className="workspace-gutters mx-auto w-full min-w-0 max-w-5xl py-5"><AccountSSHKeys api={desktopSSHKeyApi} /></div>
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}
