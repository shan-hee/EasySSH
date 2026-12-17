import { ListScroll } from "@/components/ui/scroll-area"
import { InlineStatusBadge } from "@/components/ui/inline-status-badge"

import * as React from "react"
import { Activity, Loader2, RefreshCw } from "lucide-react"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import type { SshWorkspaceActivityLogAdapter, WorkspaceActivityLogItem } from "@/lib/session/workspace"
import { useTranslation } from "react-i18next"
import { PageLoading } from "@/components/page-loading"

type ActivityLogStatus = WorkspaceActivityLogItem["status"]

function getStatusLabel(t: (key: string) => string, status: ActivityLogStatus) {
  if (status === "success") return t("filterStatusSuccessLabel")
  if (status === "warning") return t("filterStatusWarningLabel")
  if (status === "pending") return t("statusPending")
  if (status === "running") return t("statusRunning")
  if (status === "partial") return t("statusPartial")
  if (status === "canceled") return t("statusCanceled")
  if (status === "timeout") return t("statusTimeout")
  return t(status === "failure" ? "filterStatusFailureLabel" : "statusUnknown")
}

export function ActivityLogPane({ compact = false }: { compact?: boolean }) {
  const workspace = useOptionalSshWorkspace()
  const adapter = workspace?.adapters.activityLog

  // 未启用的入口不挂载内容，也不请求其翻译资源。
  if (workspace?.capabilities.activityLog === false || !adapter) {
    return null
  }

  return (
    <React.Suspense fallback={null}>
      <ActivityLogPaneContent compact={compact} adapter={adapter} />
    </React.Suspense>
  )
}

function ActivityLogPaneContent({ compact, adapter }: {
  compact: boolean
  adapter: SshWorkspaceActivityLogAdapter
}) {
  const { t } = useTranslation("logsAudit")
  const [open, setOpen] = React.useState(false)
  const [loading, setLoading] = React.useState(false)
  const [loadFailed, setLoadFailed] = React.useState(false)
  const [items, setItems] = React.useState<WorkspaceActivityLogItem[]>([])
  const actionLabels = React.useMemo(() => ({
    ssh_connect: t("actionConnect"),
    ssh_disconnect: t("actionDisconnect"),
    sftp_upload: t("actionUpload"),
    sftp_download: t("actionDownload"),
    sftp_transfer: t("actionTransfer"),
    sftp_delete: t("actionDelete"),
    sftp_rename: t("actionRename"),
    sftp_mkdir: t("actionMkdir"),
    sftp_chmod: t("actionChmod"),
    monitoring_query: t("actionMonitoringQuery"),
  }), [t])

  const loadItems = React.useCallback(async () => {
    try {
      setLoading(true)
      setLoadFailed(false)
      const result = await adapter.list({ page: 1, limit: 8 })
      setItems(result.items)
    } catch {
      setLoadFailed(true)
    } finally {
      setLoading(false)
    }
  }, [adapter])

  React.useEffect(() => {
    if (open) {
      void loadItems()
    }
  }, [loadItems, open])

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className={compact ? "h-7 w-7 rounded-md" : "h-8 w-8"}
          title={t("activityPageTitle")}
          aria-label={t("activityPageTitle")}
        >
          <Activity className={compact ? "h-3.5 w-3.5" : "h-4 w-4"} />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(21rem,calc(100vw-1.5rem))] p-0">
        <div className="flex items-center justify-between border-b px-3 py-2">
          <div className="text-sm font-medium">{t("activityPageTitle")}</div>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7"
            onClick={() => void loadItems()}
            disabled={loading}
            title={t("refresh")}
            aria-label={t("refresh")}
          >
            {loading ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <RefreshCw className="h-3.5 w-3.5" />
            )}
          </Button>
        </div>
        <ListScroll className="max-h-[min(20rem,55dvh)]" contentClassName="p-2" aria-busy={loading}>
          {loadFailed && <p role="alert" className="px-2 py-2 text-xs text-negative">{t("toastLoadFailed")}</p>}
          {loading && items.length === 0 ? (
            <PageLoading className="h-24 min-h-0" />
          ) : !loadFailed && items.length === 0 ? (
            <div className="flex h-24 items-center justify-center text-sm text-muted-foreground">
              {t("activityEmpty")}
            </div>
          ) : (
            <div className="space-y-1">
              {items.map((item) => {
                const knownLabel = actionLabels[item.action as keyof typeof actionLabels]
                const label = typeof knownLabel === "string" ? knownLabel : t("actionOther")
                const resource = item.resource?.trim()
                return (
                  <div key={item.id} className="rounded-md px-2 py-2 hover:bg-surface-hover">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0 truncate text-sm font-medium" title={typeof knownLabel === "string" ? label : item.action}>{label}</div>
                      <InlineStatusBadge label={getStatusLabel(t, item.status)} status={item.status ?? "unknown"} />
                    </div>
                    {resource && resource !== label && <div className="mt-0.5 truncate text-xs text-muted-foreground" title={resource}>{resource}</div>}
                    <div className="mt-0.5 text-xs text-muted-foreground"><LogTimestamp value={item.createdAt} inline /></div>
                  </div>
                )
              })}
            </div>
          )}
        </ListScroll>
      </PopoverContent>
    </Popover>
  )
}
