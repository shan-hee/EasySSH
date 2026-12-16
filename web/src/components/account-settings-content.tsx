import { lazy, Suspense } from "react"
import { Bell, Lock, Key, User, Monitor, Info, RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@easyssh/app/components/ui/select"
import { sshKeyApi, generateSSHKey } from "@easyssh/app/lib/api/ssh-keys"
import { webSyncAdapter } from "@easyssh/app/lib/sync/web-adapter"
import { SettingsLoading } from "@easyssh/app/components/settings/settings-loading"
import { AccountProfile } from "./settings/account-profile"
import type { AccountSection } from "./settings-dialog"

const Security = lazy(() => import("./settings/account-security").then(m => ({ default: m.AccountSecurity })))
const Devices = lazy(() => import("./settings/account-devices").then(m => ({ default: m.AccountDevices })))
const SSHKeys = lazy(() => import("@easyssh/app/components/settings/account-ssh-keys").then(m => ({ default: m.AccountSSHKeys })))
const Notifications = lazy(() => import("./settings/account-notifications").then(m => ({ default: m.AccountNotifications })))
const About = lazy(() => import("./settings/account-about").then(m => ({ default: m.AccountAbout })))
const Sync = lazy(() => import("@easyssh/app/components/settings/sync-panel").then(m => ({ default: m.SyncPanel })))
const sshKeys = { ...sshKeyApi, generate: generateSSHKey }

const items = [
  { id: "profile", icon: User, label: "navProfile" },
  { id: "security", icon: Lock, label: "navSecurity" },
  { id: "devices", icon: Monitor, label: "navDevices" },
  { id: "sshKeys", icon: Key, label: "navSSHKeys" },
  { id: "notifications", icon: Bell, label: "navNotifications" },
  { id: "sync", icon: RefreshCw, label: "navSync" },
  { id: "about", icon: Info, label: "navAbout" },
] as const

export default function AccountSettingsContent({ active, onSelect }: {
  active: AccountSection
  onSelect: (section: AccountSection) => void
}) {
  const { t } = useTranslation("accountSettings")
  const selected = items.find(item => item.id === active) ?? items[0]
  return (
    <div className="flex min-h-0 flex-1 flex-col md:flex-row">
      <nav aria-label={t("selectPlaceholder")} className="scrollbar-custom hidden w-44 shrink-0 space-y-0.5 overflow-y-auto border-r border-divider p-3 [scrollbar-gutter:stable] md:block lg:w-48">
        {items.map(item => (
          <button
            key={item.id}
            type="button"
            onClick={() => onSelect(item.id)}
            aria-current={active === item.id ? "page" : undefined}
            className="flex w-full items-center gap-2 rounded-md px-2.5 py-2 text-left text-sm text-muted-foreground hover:bg-surface-hover hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring aria-[current=page]:bg-surface-selected aria-[current=page]:font-medium aria-[current=page]:text-foreground"
          >
            <item.icon aria-hidden="true" className="size-4 shrink-0" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{t(item.label)}</span>
          </button>
        ))}
      </nav>
      <div className="shrink-0 px-4 pt-3 md:hidden">
        <Select value={active} onValueChange={id => {
          const item = items.find(candidate => candidate.id === id)
          if (item) onSelect(item.id)
        }}>
          <SelectTrigger className="w-full" aria-label={t("selectPlaceholder")}><SelectValue /></SelectTrigger>
          <SelectContent>
            {items.map(item => <SelectItem key={item.id} value={item.id}>{t(item.label)}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>
      <section key={active} aria-label={t(selected.label)} className="scrollbar-custom @container/account min-h-0 min-w-0 flex-1 space-y-5 overflow-y-auto p-4 [scrollbar-gutter:stable] sm:p-6">
        <h3 className="workspace-section-heading hidden md:block">{t(selected.label)}</h3>
        <Suspense fallback={<SettingsLoading />}>
          {active === "profile" && <AccountProfile />}
          {active === "security" && <Security />}
          {active === "devices" && <Devices />}
          {active === "notifications" && <Notifications />}
          {active === "sshKeys" && <SSHKeys api={sshKeys} />}
          {active === "sync" && <Sync adapter={webSyncAdapter} desktopMode={false} />}
          {active === "about" && <About />}
        </Suspense>
      </section>
    </div>
  )
}
