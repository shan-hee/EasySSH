import { useCallback, useEffect, useState, type ReactNode } from "react"
import { Browser, Window } from "@wailsio/runtime"
import { BookOpen, Eraser, Plug } from "lucide-react"
import { Button } from "@easyssh/app/components/ui/button"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@easyssh/app/components/ui/dropdown-menu"
import {
  Activity,
  ArchiveRestore,
  Bot,
  FileText,
  Globe,
  Info,
  KeyRound,
  ListChecks,
  Loader2,
  Menu,
  Minus,
  RefreshCw,
  Square,
  X,
  toast,
} from "@easyssh/app/desktop"
import type { Locale } from "@easyssh/app/i18n"
import type { DesktopRuntimeBindingInfo } from "../adapters/desktop-runtime"
import { DesktopHeaderActions } from "./desktop-header-actions"
import { DesktopSyncAction } from "./desktop-sync-action"
import { DesktopProxyDialog } from "./desktop-proxy-dialog"
import { desktopUpdateApi, type DesktopUpdateCheckResult } from "../adapters/desktop-update-api"
import { DesktopInlineUpdateAction } from "./desktop-inline-update-action"
import { useTranslation } from "react-i18next"
import { cn } from "@easyssh/app/lib/utils"
import { useIntentPreload } from "@easyssh/app/hooks/use-intent-preload"
import { preloadDesktopView, type DesktopContentView, type DesktopView } from "./desktop-view-registry"
import { DesktopMCPApprovalIndicator } from "../mcp/mcp-approval-indicator"

const windowActionErrorMessage = "Failed to run window action:"
const githubLabel = "GitHub"
const githubUrl = "https://github.com/shan-hee/EasySSH"
const aboutRowClassName = "grid min-w-0 grid-cols-[minmax(5.5rem,auto)_minmax(0,1fr)] items-start gap-3 border-b py-3 text-sm last:border-b-0"
const toolbarIconButtonClassName = "size-[30px] [--wails-draggable:no-drag]"
const windowButtonClassName = "inline-flex h-full w-9 items-center justify-center bg-transparent text-foreground outline-none transition-colors duration-150 hover:bg-accent focus-visible:bg-accent focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-ring sm:w-[46px] [--wails-draggable:no-drag]"

function runWindowAction(action: () => Promise<void>) {
  void action().catch((error) => {
    console.error(windowActionErrorMessage, error)
  })
}

function DesktopAboutDialog({
  open,
  onOpenChange,
  runtime,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  runtime: DesktopRuntimeBindingInfo | null
}) {
  const { t } = useTranslation("desktop")
  const version = runtime?.version || t("desktopUnknownLabel")
  const rows = [
    [t("desktopPlatformLabel"), runtime?.platform || t("desktopUnknownLabel")],
    [t("desktopArchLabel"), runtime?.arch || t("desktopUnknownLabel")],
    [t("desktopDataDirLabel"), runtime?.dataDir || t("desktopUnknownLabel")],
  ] as const

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(28rem,calc(100dvh-2rem))] sm:max-w-xl [--wails-draggable:no-drag]`}>
        <FormDialogHeader icon={<Info className="size-4" />} title={t("aboutDesktopTitle")} description="EasySSH" />

        <FormDialogBody>
          <div className="min-w-0">
          <div className={aboutRowClassName}>
            <span className="text-muted-foreground">{t("desktopVersionLabel")}</span>
            <DesktopAboutVersionValue version={version} />
          </div>
          {rows.map(([label, value]) => (
            <div key={label} className={aboutRowClassName}>
              <span className="text-muted-foreground">{label}</span>
              <span className="min-w-0 select-text break-all font-mono text-[13px]">{value}</span>
            </div>
          ))}
          </div>
        </FormDialogBody>

        <FormDialogFooter>
          <Button variant="outline" size="sm" onClick={() => void Browser.OpenURL(githubUrl)}>
            {githubLabel}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DesktopAboutVersionValue({ version }: { version: string }) {
  const { t } = useTranslation("desktop")
  const [result, setResult] = useState<DesktopUpdateCheckResult | null>(null)
  const [checking, setChecking] = useState(false)
  const hasInlineUpdateAction = Boolean(result?.has_update && result.latest_version)

  useEffect(() => {
    let mounted = true

    desktopUpdateApi.getStatus()
      .then((next) => {
        if (mounted) setResult(next)
      })
      .catch(() => {
        // Best-effort: the inline action still lets the user check manually.
      })

    return () => {
      mounted = false
    }
  }, [])

  const handleCheckUpdate = useCallback(() => {
    if (checking) return

    setChecking(true)
    void desktopUpdateApi.checkForUpdate()
      .then((next) => {
        setResult(next)
        if (!next.has_update) {
          toast.success(t("updateLatestTitle"))
        }
      })
      .catch(() => {
        toast.error(t("updateCheckFailedTitle"))
      })
      .finally(() => setChecking(false))
  }, [checking, t])

  return (
    <span className="flex min-w-0 items-center gap-2">
      <span className="min-w-0 truncate font-medium" title={version}>{version}</span>
      <DesktopInlineUpdateAction initialResult={result} onResultChange={setResult} />
      {!hasInlineUpdateAction ? (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-[26px] min-w-[26px] shrink-0"
          disabled={checking}
          aria-label={t("updateCheckNowLabel")}
          title={t("updateCheckNowLabel")}
          onClick={handleCheckUpdate}
        >
          {checking ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
        </Button>
      ) : null}
    </span>
  )
}

function DesktopViewMenuItem({ view, onSelect, children }: {
  view: DesktopContentView
  onSelect: () => void
  children: ReactNode
}) {
  const preloadHandlers = useIntentPreload(() => preloadDesktopView(view))
  return <DropdownMenuItem {...preloadHandlers} onSelect={onSelect}>{children}</DropdownMenuItem>
}

function DesktopSettingsMenu({
  runtime,
  onOpenScripts,
  onOpenOpsContext,
  onOpenSSHKeys,
  onOpenTasks,
  onOpenActivityLogs,
  onOpenMCP,
  onOpenRetention,
  onOpenBackupRestore,
}: {
  runtime: DesktopRuntimeBindingInfo | null
  onOpenScripts: () => void
  onOpenOpsContext: () => void
  onOpenSSHKeys: () => void
  onOpenTasks: (taskID?: string) => void
  onOpenActivityLogs: () => void
  onOpenMCP: () => void
  onOpenRetention: () => void
  onOpenBackupRestore: () => void
}) {
  const { t } = useTranslation("desktop")
  const [aboutOpen, setAboutOpen] = useState(false)
  const [proxyOpen, setProxyOpen] = useState(false)

  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className={toolbarIconButtonClassName}
            aria-label={t("settingsLabel")}
            title={t("settingsLabel")}
          >
            <Menu className="h-4 w-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56 [--wails-draggable:no-drag] [&_[data-slot=dropdown-menu-item]]:cursor-default">
          <DropdownMenuLabel>{t("settingsLabel")}</DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DesktopViewMenuItem view="scripts" onSelect={onOpenScripts}>
            <FileText className="h-4 w-4" />
            <span>{t("scriptLibraryLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="ssh-keys" onSelect={onOpenSSHKeys}>
            <KeyRound className="h-4 w-4" />
            <span>{t("keyPairsLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="ops-context" onSelect={onOpenOpsContext}>
            <BookOpen className="h-4 w-4" />
            <span>{t("opsContextLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="tasks" onSelect={() => onOpenTasks()}>
            <ListChecks className="h-4 w-4" />
            <span>{t("taskManagementLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="activity-logs" onSelect={onOpenActivityLogs}>
            <Activity className="h-4 w-4" />
            <span>{t("activityLogLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="mcp" onSelect={onOpenMCP}>
            <Plug className="h-4 w-4" />
            <span>{t("mcpAccessLabel")}</span>
          </DesktopViewMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setProxyOpen(true)}>
            <Globe className="h-4 w-4" />
            <span>{t("networkProxyLabel")}</span>
          </DropdownMenuItem>
          <DesktopViewMenuItem view="retention" onSelect={onOpenRetention}>
            <Eraser className="h-4 w-4" />
            <span>{t("dataRetentionLabel")}</span>
          </DesktopViewMenuItem>
          <DesktopViewMenuItem view="backup-restore" onSelect={onOpenBackupRestore}>
            <ArchiveRestore className="h-4 w-4" />
            <span>{t("backupRestoreLabel")}</span>
          </DesktopViewMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setAboutOpen(true)}>
            <Info className="h-4 w-4" />
            <span>{t("aboutDesktopLabel")}</span>
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>

      <DesktopAboutDialog
        open={aboutOpen}
        onOpenChange={setAboutOpen}
        runtime={runtime}
      />
      <DesktopProxyDialog open={proxyOpen} onOpenChange={setProxyOpen} platform={runtime?.platform} />
    </>
  )
}

export function DesktopWindowActions({
  runtime,
  activeView,
  locale,
  onToggleAiAssistant,
  onLocaleChange,
  onOpenScripts,
  onOpenOpsContext,
  onOpenSSHKeys,
  onOpenTasks,
  onOpenActivityLogs,
  onOpenMCP,
  onOpenRetention,
  onOpenBackupRestore,
  onOpenSync,
}: {
  runtime: DesktopRuntimeBindingInfo | null
  activeView: DesktopView
  locale: Locale
  onToggleAiAssistant: () => void
  onLocaleChange: (locale: Locale) => void
  onOpenScripts: () => void
  onOpenOpsContext: () => void
  onOpenSSHKeys: () => void
  onOpenTasks: (taskID?: string) => void
  onOpenActivityLogs: () => void
  onOpenMCP: () => void
  onOpenRetention: () => void
  onOpenBackupRestore: () => void
  onOpenSync: () => void
}) {
  const { t } = useTranslation("desktop")
  const aiPreloadHandlers = useIntentPreload(() => preloadDesktopView("ai"))
  const handleMinimize = useCallback(() => {
    runWindowAction(() => Window.Minimise())
  }, [])

  const handleMaximize = useCallback(() => {
    runWindowAction(() => Window.ToggleMaximise())
  }, [])

  const handleClose = useCallback(() => {
    runWindowAction(() => Window.Close())
  }, [])

  return (
    <div className="flex h-full min-w-0 shrink-0 items-center gap-1 pl-2 text-foreground [--wails-draggable:no-drag] [&_[data-radix-popper-content-wrapper]]:[--wails-draggable:no-drag] [&_a]:[--wails-draggable:no-drag] [&_button]:[--wails-draggable:no-drag] [&_svg]:pointer-events-none">
      <DesktopMCPApprovalIndicator />
      {activeView !== "ai" && (
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className={toolbarIconButtonClassName}
          aria-label={t("aiAssistantLabel")}
          title={t("aiAssistantLabel")}
          {...aiPreloadHandlers}
          onClick={onToggleAiAssistant}
        >
          <Bot className="h-4 w-4" />
        </Button>
      )}
      <DesktopSyncAction onOpenSettings={onOpenSync} />
      <DesktopSettingsMenu
        runtime={runtime}
        onOpenScripts={onOpenScripts}
        onOpenOpsContext={onOpenOpsContext}
        onOpenSSHKeys={onOpenSSHKeys}
        onOpenTasks={onOpenTasks}
        onOpenActivityLogs={onOpenActivityLogs}
        onOpenMCP={onOpenMCP}
        onOpenRetention={onOpenRetention}
        onOpenBackupRestore={onOpenBackupRestore}
      />
      <DesktopHeaderActions locale={locale} onLocaleChange={onLocaleChange} onOpenTask={onOpenTasks} />
      <div className="ml-1 flex h-full items-stretch [--wails-draggable:no-drag]" role="group" aria-label={t("windowControlsLabel")}>
        <button
          type="button"
          className={windowButtonClassName}
          aria-label={t("windowMinimizeLabel")}
          title={t("windowMinimizeLabel")}
          onClick={handleMinimize}
        >
          <Minus className="h-4 w-4" />
        </button>
        <button
          type="button"
          className={windowButtonClassName}
          aria-label={t("windowMaximizeLabel")}
          title={t("windowMaximizeLabel")}
          onClick={handleMaximize}
        >
          <Square className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className={cn(
            windowButtonClassName,
            "hover:!bg-destructive hover:text-white focus-visible:!bg-destructive focus-visible:text-white"
          )}
          aria-label={t("windowCloseLabel")}
          title={t("windowCloseLabel")}
          onClick={handleClose}
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    </div>
  )
}
