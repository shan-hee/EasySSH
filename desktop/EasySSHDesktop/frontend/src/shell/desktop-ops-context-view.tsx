import type { Locale } from "@easyssh/app/i18n"
import { OpsContextWorkspace, type OpsContextWorkspaceProps } from "@easyssh/app/components/ai-mcp/ops-context-workspace"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"

export function DesktopOpsContextView({ locale, ...props }: OpsContextWorkspaceProps & { locale: Locale }) {
  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent scrollable={false}>
        <OpsContextWorkspace {...props} />
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}
