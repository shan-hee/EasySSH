import { Suspense, useEffect } from "react"
import { Navigate, useBlocker, useLocation, useNavigate, useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Archive, Bot, Cable, Clock3, Eraser, Fingerprint, Globe, Mail, Settings, Shield, Workflow } from "lucide-react"
import { PageHeader } from "@/components/page-header"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { cn } from "@/lib/utils"
import { SettingsLoading } from "@/components/settings/settings-loading"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Button } from "@/components/ui/button"
import { SettingsActionsProvider, SettingsHeaderActions, useSettingsState } from "@/components/settings/settings-actions"
import { getMovedSettingsPath, settingsSections, type SettingsSectionId } from "@/lib/settings-section-registry"
import { ResourceBoundary } from "@/components/resource-boundary"
import { useIntentPreload } from "@/hooks/use-intent-preload"

interface SettingsItem {
  id: SettingsSectionId
  nameKey: string
  icon: React.ElementType
}

interface SettingsGroup {
  id: string
  nameKey: string
  items: SettingsItem[]
}

const groups: SettingsGroup[] = [
  { id: "general", nameKey: "groupGeneral", items: [
    { id: "basic", nameKey: "itemBasic", icon: Settings },
    { id: "workspace", nameKey: "itemWorkspace", icon: Workflow },
    { id: "scheduled-tasks", nameKey: "itemScheduledTasks", icon: Clock3 },
  ] },
  { id: "security", nameKey: "groupIdentity", items: [
    { id: "authentication", nameKey: "itemAuthentication", icon: Fingerprint },
    { id: "access-control", nameKey: "itemAccessControl", icon: Shield },
    { id: "network", nameKey: "itemNetworkDeployment", icon: Globe },
    { id: "file-transfer", nameKey: "itemFileTransfer", icon: Cable },
  ] },
  { id: "integrations", nameKey: "groupIntegrations", items: [
    { id: "ai-config", nameKey: "itemAIConfig", icon: Bot },
    { id: "notification-config", nameKey: "itemNotificationConfig", icon: Mail },
  ] },
  { id: "data", nameKey: "groupData", items: [
    { id: "retention", nameKey: "itemRetention", icon: Eraser },
    { id: "backup", nameKey: "itemBackup", icon: Archive },
  ] },
]

const items = groups.flatMap((group) => group.items)

function NavigationButton({ item, active, disabled, onClick }: { item: SettingsItem; active: boolean; disabled: boolean; onClick: () => void }) {
  const { t } = useTranslation("settingsMain")
  const preloadHandlers = useIntentPreload(() => { void settingsSections[item.id].preload().catch(() => undefined) })
  return (
    <button
      type="button"
      {...preloadHandlers}
      aria-current={active ? "page" : undefined}
      disabled={disabled}
      onClick={() => { preloadHandlers.onClick(); onClick() }}
      className={cn(
        "flex min-h-9 w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm transition-colors focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring disabled:opacity-60",
        active ? "bg-surface-selected font-medium text-foreground" : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
      )}
    >
      <item.icon aria-hidden="true" className="size-4 shrink-0" />
      <span className="min-w-0 break-words">{t(item.nameKey)}</span>
    </button>
  )
}

function SettingsContent() {
  const { t } = useTranslation("settingsMain")
  const { t: common } = useTranslation("common")
  const { confirm, confirmDialog } = useConfirmDialog()
  const { dirty, saving, failed } = useSettingsState()
  const { runtime } = useRuntime()
  // Guard dashboard navigation (including Back), never auth or permission redirects.
  const blocker = useBlocker(({ currentLocation, nextLocation }) => {
    if ((!dirty && !saving) || !runtime || !isRouteAllowed(runtime, currentLocation.pathname)) return false
    if (!/^\/dashboard(?:\/|$)/.test(nextLocation.pathname)) return false
    if (currentLocation.pathname !== nextLocation.pathname) return true
    return new URLSearchParams(currentLocation.search).get("section") !== new URLSearchParams(nextLocation.search).get("section")
  })
  useEffect(() => {
    if (blocker.state !== "blocked") return
    if (saving) {
      blocker.reset()
      return
    }
    let active = true
    void confirm({
      title: t("discardTitle"), description: t("discardHint"), confirmText: t("discard"), variant: "destructive",
    }).then(approved => {
      if (!active) return
      if (approved) blocker.proceed()
      else blocker.reset()
    })
    return () => { active = false }
  }, [blocker, confirm, saving, t])
  useEffect(() => {
    if (!dirty) return
    const warn = (event: BeforeUnloadEvent) => {
      event.preventDefault()
      event.returnValue = true
    }
    window.addEventListener("beforeunload", warn)
    return () => window.removeEventListener("beforeunload", warn)
  }, [dirty])
  const navigate = useNavigate()
  const { pathname, hash } = useLocation()
  const [searchParams] = useSearchParams()
  const requestedSection = searchParams.get("section") || "basic"
  const movedPath = getMovedSettingsPath(requestedSection)
  if (movedPath) {
    const next = new URLSearchParams(searchParams)
    next.delete("section")
    return <Navigate to={{ pathname: movedPath, search: next.toString(), hash }} replace />
  }
  const activeSection = items.some((item) => item.id === requestedSection) ? requestedSection : "basic"
  const activeItem = items.find((item) => item.id === activeSection) ?? items[0]
  const activeResource = settingsSections[activeItem.id]
  const ActiveComponent = activeResource.Component

  const selectSection = (section: string) => {
    if (saving || section === activeSection) return
    const next = new URLSearchParams(searchParams)
    next.set("section", section)
    navigate(`${pathname}?${next.toString()}`, { replace: true })
  }

  return (
    <>
      {confirmDialog}
      <PageHeader title={t("pageTitle")} />
      <DashboardPageContent
        maxWidth="wide"
        className="min-h-0 gap-3 overflow-hidden lg:flex-row lg:items-start lg:gap-6 xl:gap-8"
      >
        <div className="flex shrink-0 items-center gap-2 lg:hidden">
          <Select value={activeItem.id} onValueChange={selectSection} disabled={saving}>
            <SelectTrigger className="min-w-0 flex-1" aria-label={t("navigationTitle")}><SelectValue /></SelectTrigger>
            <SelectContent>
              {groups.map(group => (
                <SelectGroup key={group.id}>
                  <SelectLabel>{t(group.nameKey)}</SelectLabel>
                  {group.items.map(item => (
                    <SelectItem key={item.id} value={item.id}>{t(item.nameKey)}</SelectItem>
                  ))}
                </SelectGroup>
              ))}
            </SelectContent>
          </Select>
          <span role="status" className="sr-only">{saving ? common("saving") : dirty ? t("unsaved") : ""}</span>
          {failed.length === 0 && <SettingsHeaderActions compact />}
        </div>

        <nav aria-label={t("navigationTitle")} className="scrollbar-custom hidden max-h-full w-52 shrink-0 space-y-4 overflow-y-auto border-r border-divider pr-4 lg:block">
          {groups.map(group => (
            <section key={group.id} className="space-y-0.5">
              <h2 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{t(group.nameKey)}</h2>
              {group.items.map(item => (
                <NavigationButton key={item.id} item={item} active={item.id === activeSection} disabled={saving} onClick={() => void selectSection(item.id)} />
              ))}
            </section>
          ))}
        </nav>
        <section key={activeItem.id} aria-label={t(activeItem.nameKey)}
          className="scrollbar-custom @container/settings min-h-0 w-full min-w-0 flex-1 overflow-y-auto scroll-pt-16 lg:h-full">
          <div className={cn("w-full px-1 pb-8", activeItem.id !== "backup" && "max-w-[var(--reading-width)]")}>
            <div className="sticky top-0 z-10 mb-5 hidden min-h-12 items-center justify-between gap-3 border-b border-divider bg-background py-2 lg:flex">
              <h2 className="workspace-section-heading min-w-0 [overflow-wrap:anywhere]">{t(activeItem.nameKey)}</h2>
              <div className="flex shrink-0 items-center gap-3">
                <p role="status" className="text-xs text-muted-foreground">
                  {saving
                    ? common("saving")
                    : dirty
                      ? t("unsaved")
                      : failed.length === 0 && activeItem.id !== "backup"
                        ? t("saveBehaviorHint")
                        : ""}
                </p>
                {failed.length === 0 && <SettingsHeaderActions />}
              </div>
            </div>
            {["access-control", "notification-config", "backup"].includes(activeItem.id) && (
              <p className="mb-5 text-sm leading-6 text-muted-foreground">{t(`${activeItem.nameKey}Description`)}</p>
            )}
            {failed.length > 0 && (
              <div role="alert" className="space-y-3 py-3 text-sm text-negative">
                <p className="break-words">{failed[0]?.loadError}</p>
                <Button variant="outline" size="sm" onClick={() => failed.forEach(entry => entry.retry())}>{common("retry")}</Button>
              </div>
            )}
            <div hidden={failed.length > 0} inert={saving} aria-busy={saving}>
              <ResourceBoundary onRetry={activeResource.reset}>
                <Suspense fallback={<SettingsLoading />}>
                  <ActiveComponent />
                </Suspense>
              </ResourceBoundary>
            </div>
          </div>
        </section>
      </DashboardPageContent>
    </>
  )
}

export default function SettingsPage() {
  return <SettingsActionsProvider><SettingsContent /></SettingsActionsProvider>
}
