import { useMemo } from "react"
import { useQuery } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import { Lock, Pencil, Server as ServerIcon, Shield } from "lucide-react"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Button } from "@easyssh/app/components/ui/button"
import { InlineStatusBadge } from "@easyssh/app/components/ui/inline-status-badge"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import { LogTimestamp } from "@easyssh/app/components/logs/log-table-parts"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { formatHostPort, loadAllServers } from "@easyssh/app/lib/server-utils"
import { createDesktopServerApi } from "../adapters/desktop-server-api"
import type { DesktopMCPClient } from "../adapters/desktop-mcp-api"
import {
  formatClientScopeSummary,
  mapClientStatusTone,
  permissionModeBadgeVariant,
  resolveScopedLocalServers,
} from "./mcp-helpers"

export function MCPClientPermissionsDialog({
  client,
  onClose,
  onEdit,
}: {
  client: DesktopMCPClient | null
  onClose: () => void
  onEdit: (client: DesktopMCPClient) => void
}) {
  const { t } = useTranslation("desktopMcp")
  const serverApi = useMemo(() => createDesktopServerApi(), [])

  const serversQuery = useQuery({
    queryKey: queryKeys.desktopMcp.servers,
    queryFn: async () => {
      const [servers, groups] = await Promise.all([
        loadAllServers((params) => serverApi.list(params)),
        serverApi.groups.list().catch(() => []),
      ])
      return { servers, groups }
    },
    enabled: Boolean(client),
    staleTime: 15_000,
  })

  const resolvedServers = useMemo(() => {
    if (!client) return []
    return resolveScopedLocalServers(serversQuery.data?.servers ?? [], client.scope)
  }, [client, serversQuery.data?.servers])

  return (
    <Dialog
      open={Boolean(client)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        dismissOnEscape
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-xl [--wails-draggable:no-drag]`}
      >
        {client ? (
          <>
            <FormDialogHeader
              icon={<Shield className="size-4" />}
              title={(
                <span className="flex min-w-0 flex-wrap items-center gap-2">
                  <span className="truncate">{client.name}</span>
                    <InlineStatusBadge
                      status={mapClientStatusTone(client.connection_status)}
                      label={t(`clients.status.${client.connection_status}`)}
                    />
                </span>
              )}
              description={formatClientScopeSummary(client, t)}
            />

            <FormDialogBody contentClassName="space-y-5 px-6 py-4">
              {/* Mode */}
              <section className="space-y-1.5">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("permissionsDialog.modeSection")}
                </h3>
                <div className="flex items-start gap-2.5 rounded-lg bg-muted/35 p-3">
                  <Badge
                    variant={permissionModeBadgeVariant(client.permission_mode)}
                    className="mt-0.5 shrink-0 font-normal"
                  >
                    {t(`modes.${client.permission_mode}.label`)}
                  </Badge>
                  <FormDialogHint ariaLabel={t(`modes.${client.permission_mode}.description`)}>
                    {t(`modes.${client.permission_mode}.description`)}
                  </FormDialogHint>
                </div>
              </section>

              {/* Metadata */}
              <section className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-3">
                <div>
                  <div className="text-muted-foreground">{t("clients.columns.expiry")}</div>
                  <div className="mt-0.5 font-medium text-foreground">
                    {client.expires_at ? (
                      <LogTimestamp value={client.expires_at} inline />
                    ) : (
                      t("clients.permanent")
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">{t("clients.columns.lastUsed")}</div>
                  <div className="mt-0.5 font-medium text-foreground">
                    {client.last_used_at ? (
                      <LogTimestamp value={client.last_used_at} inline />
                    ) : (
                      t("clients.neverUsed")
                    )}
                  </div>
                </div>
                <div>
                  <div className="text-muted-foreground">{t("permissionsDialog.activeSessions")}</div>
                  <div className="mt-0.5 font-mono font-medium tabular-nums text-foreground">
                    {client.active_sessions}
                  </div>
                </div>
                {client.credential_prefix ? (
                  <div>
                    <div className="text-muted-foreground">{t("permissionsDialog.credentialPrefix")}</div>
                    <code className="mt-0.5 block font-mono text-xs text-foreground">
                      {client.credential_prefix}
                    </code>
                  </div>
                ) : null}
                <div>
                  <div className="text-muted-foreground">{t("permissionsDialog.createdAt")}</div>
                  <div className="mt-0.5 text-foreground">
                    <LogTimestamp value={client.created_at} inline />
                  </div>
                </div>
              </section>

              {/* Resolved local servers */}
              <section className="space-y-2 border-t border-divider pt-4">
                <h3 className="text-xs font-medium text-muted-foreground">
                  {t("permissionsDialog.resolvedServers", { count: resolvedServers.length })}
                </h3>
                {resolvedServers.length === 0 ? (
                  <p className="py-4 text-center text-xs text-muted-foreground">
                    {t("permissionsDialog.noResolvedServers")}
                  </p>
                ) : (
                  <div className="divide-y divide-divider rounded-lg border border-divider">
                    {resolvedServers.map((server) => (
                      <div key={server.id} className="flex items-center gap-2.5 px-3 py-2 text-xs">
                        <ServerIcon className="size-3.5 shrink-0 text-muted-foreground" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-medium text-foreground">
                            {server.name || server.host}
                          </p>
                          <p className="truncate font-mono text-[11px] text-muted-foreground">
                            {server.username}@{formatHostPort(server.host, server.port)}
                            {server.group ? ` · ${server.group}` : ""}
                          </p>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <div className="flex items-center gap-1.5">
                <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                <FormDialogHint ariaLabel={t("dialog.securityGuard")}>{t("dialog.securityGuard")}</FormDialogHint>
              </div>
            </FormDialogBody>

            {!client.revoked ? (
              <FormDialogFooter>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    onClose()
                    onEdit(client)
                  }}
                >
                  <Pencil className="size-3.5" />
                  {t("permissionsDialog.edit")}
                </Button>
              </FormDialogFooter>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
