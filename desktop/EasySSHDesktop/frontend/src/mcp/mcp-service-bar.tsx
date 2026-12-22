import { useState } from "react"
import { useTranslation } from "react-i18next"
import {
  AlertCircle,
  Loader2,
  Plus,
  RefreshCw,
  ShieldAlert,
  Terminal,
} from "lucide-react"
import { toast } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { Switch } from "@easyssh/app/components/ui/switch"
import { InlineStatusBadge } from "@easyssh/app/components/ui/inline-status-badge"
import { RollingNumber } from "@easyssh/app/components/motion/rolling-number"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { cn } from "@easyssh/app/lib/utils"
import {
  desktopMCPApi,
  type DesktopMCPSettings,
  type DesktopMCPStatus,
} from "../adapters/desktop-mcp-api"

export function MCPServiceBar({
  status,
  loading,
  error,
  pendingApprovalsCount,
  onRetry,
  onStatusUpdated,
  onCreateClient,
  onOpenApprovals,
}: {
  status: DesktopMCPStatus | undefined
  loading: boolean
  error: unknown
  pendingApprovalsCount: number
  onRetry: () => void
  onStatusUpdated: (next: DesktopMCPStatus) => void
  onCreateClient: () => void
  onOpenApprovals: () => void
}) {
  const { t } = useTranslation("desktopMcp")
  const [savingKey, setSavingKey] = useState<keyof DesktopMCPSettings | "restart" | null>(null)

  const settings: DesktopMCPSettings = status?.settings ?? {
    enabled: false,
    auto_start_on_agent_call: true,
    auto_start_minimized_to_tray: true,
  }

  const runState = status?.state ?? (settings.enabled ? "running" : "stopped")
  const statusTone =
    runState === "running"
      ? "connected"
      : runState === "starting"
        ? "warning"
        : runState === "error"
          ? "failure"
          : "inactive"

  const updateSetting = async (patch: Partial<DesktopMCPSettings>, key: keyof DesktopMCPSettings) => {
    if (savingKey) return
    const nextSettings: DesktopMCPSettings = {
      ...settings,
      ...patch,
    }
    setSavingKey(key)
    try {
      const updated = await desktopMCPApi.updateSettings(nextSettings)
      onStatusUpdated(updated)
      if (key === "enabled") {
        toast.success(t(updated.settings.enabled ? "service.enabledToast" : "service.disabledToast"))
      }
    } catch (err) {
      toast.error(getErrorMessage(err, t("service.saveFailed")))
    } finally {
      setSavingKey(null)
    }
  }

  const handleRestart = async () => {
    if (savingKey) return
    setSavingKey("restart")
    try {
      const updated = await desktopMCPApi.restartService()
      onStatusUpdated(updated)
    } catch (err) {
      toast.error(getErrorMessage(err, t("service.saveFailed")))
    } finally {
      setSavingKey(null)
    }
  }

  return (
    <section className="shrink-0 space-y-3" aria-label={t("service.title")}>
      {/* Primary status & action row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
          <div className="flex items-center gap-2.5">
            <Switch
              id="desktop-mcp-enabled"
              checked={settings.enabled}
              disabled={loading || savingKey !== null}
              aria-label={t("service.enableLabel")}
              onCheckedChange={(checked) => void updateSetting({ enabled: checked }, "enabled")}
            />
            <label
              htmlFor="desktop-mcp-enabled"
              className="cursor-pointer text-sm font-medium text-foreground select-none"
            >
              {t("service.enableLabel")}
            </label>
          </div>

          <InlineStatusBadge
            status={statusTone}
            label={t(`service.${runState}`)}
          />

          <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
            <Terminal className="size-3.5" aria-hidden="true" />
            <span>{t("service.protocolStdio")}</span>
          </span>

          {runState === "running" && status ? (
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("service.connectedClients", { count: status.active_clients })}
              {status.active_connections > 0 ? (
                <>
                  {" · "}
                  <RollingNumber value={status.active_connections} />{" "}
                  {t("service.activeConnections", { count: status.active_connections }).replace(/^\d+\s*/, "")}
                </>
              ) : null}
            </span>
          ) : null}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {pendingApprovalsCount > 0 ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="border-caution/40 bg-caution/10 text-caution hover:bg-caution/15 hover:text-caution"
              onClick={onOpenApprovals}
            >
              <ShieldAlert className="size-3.5" />
              <span>{t("service.pendingApprovalsBadge", { count: pendingApprovalsCount })}</span>
            </Button>
          ) : null}
          <Button type="button" size="sm" onClick={onCreateClient}>
            <Plus className="size-4" />
            {t("clients.create")}
          </Button>
        </div>
      </div>

      {/* Launch behavior controls */}
      <div className="flex flex-wrap items-center gap-x-6 gap-y-2.5 border-y border-divider py-2.5 text-xs">
        <label className="flex cursor-pointer items-center gap-2.5 select-none">
          <Switch
            checked={settings.auto_start_on_agent_call}
            disabled={loading || savingKey !== null}
            onCheckedChange={(checked) =>
              void updateSetting({ auto_start_on_agent_call: checked }, "auto_start_on_agent_call")
            }
          />
          <span className="flex flex-col">
            <span className="font-medium text-foreground">{t("service.autoStartLabel")}</span>
            <span className="text-muted-foreground">{t("service.autoStartHint")}</span>
          </span>
        </label>

        <label
          className={cn(
            "flex cursor-pointer items-center gap-2.5 select-none transition-opacity",
            !settings.auto_start_on_agent_call && "cursor-not-allowed opacity-50",
          )}
        >
          <Switch
            checked={settings.auto_start_minimized_to_tray}
            disabled={loading || savingKey !== null || !settings.auto_start_on_agent_call}
            onCheckedChange={(checked) =>
              void updateSetting(
                { auto_start_minimized_to_tray: checked },
                "auto_start_minimized_to_tray",
              )
            }
          />
          <span className="flex flex-col">
            <span className="font-medium text-foreground">{t("service.autoStartTrayLabel")}</span>
            <span className="text-muted-foreground">{t("service.autoStartTrayHint")}</span>
          </span>
        </label>
      </div>

      {/* Error alert when load or service fails */}
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/[0.06] px-3 py-2 text-xs text-destructive"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="truncate">{getErrorMessage(error, t("service.loadFailed"))}</span>
          </span>
          <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={onRetry}>
            {t("service.retry")}
          </Button>
        </div>
      ) : runState === "error" && status?.error_message ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/[0.06] px-3 py-2 text-xs text-destructive"
        >
          <span className="flex min-w-0 items-center gap-2">
            <AlertCircle className="size-3.5 shrink-0" />
            <span className="break-words">{status.error_message}</span>
          </span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="h-7 text-xs"
            disabled={savingKey !== null}
            onClick={() => void handleRestart()}
          >
            {savingKey === "restart" ? (
              <Loader2 className="size-3 animate-spin" />
            ) : (
              <RefreshCw className="size-3" />
            )}
            {t("service.restart")}
          </Button>
        </div>
      ) : null}
    </section>
  )
}
