import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { ArrowLeft } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { SidebarTrigger, useSidebar } from "@easyssh/app/components/ui/sidebar"
import { desktopViews, type DesktopContentView } from "./desktop-view-registry"

/** The window controls stay mounted while the page code or translations load. */
export function DesktopPageHeader({ view, onReturnToTerminal, actions }: {
  view: DesktopContentView
  onReturnToTerminal: () => void
  actions: ReactNode
}) {
  const { t } = useTranslation("desktop", { useSuspense: false })
  const { isMobile, open, openMobile, setOpenMobile } = useSidebar()
  const expanded = isMobile ? openMobile : open

  return (
    <header className="flex h-10 shrink-0 items-center gap-1 border-b bg-transparent pl-1 sm:gap-2 sm:pl-3 [--wails-draggable:drag]">
      <Button variant="ghost" size="sm" aria-label={t("returnToTerminalLabel")} title={t("returnToTerminalLabel")} className="h-8 px-2 [--wails-draggable:no-drag]" onClick={() => {
        setOpenMobile(false)
        onReturnToTerminal()
      }}>
        <ArrowLeft className="size-4" />
        <span className="hidden md:inline">{t("returnToTerminalLabel")}</span>
      </Button>
      {view === "ai" && <SidebarTrigger
        className="[--wails-draggable:no-drag]"
        aria-label={t(expanded ? "collapseSidebarLabel" : "expandSidebarLabel")}
        aria-expanded={expanded}
        title={t(expanded ? "collapseSidebarLabel" : "expandSidebarLabel")}
      />}
      <h1 className="min-w-0 truncate text-sm font-semibold" title={t(desktopViews[view].titleKey)}>{t(desktopViews[view].titleKey)}</h1>
      <div className="min-w-0 flex-1 [--wails-draggable:drag]" />
      {actions}
    </header>
  )
}
