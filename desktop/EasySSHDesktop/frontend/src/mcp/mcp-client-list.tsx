import { useEffect, useMemo, useRef, useState } from "react"
import { useQueryClient } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import {
  Ban,
  Eye,
  KeyRound,
  Lock,
  MoreHorizontal,
  Pencil,
  Plug,
  Plus,
  RefreshCw,
  Shield,
  Trash2,
} from "lucide-react"
import { toast } from "@easyssh/app/desktop"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import { SearchInput } from "@easyssh/app/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@easyssh/app/components/ui/select"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Switch } from "@easyssh/app/components/ui/switch"
import { InlineStatusBadge } from "@easyssh/app/components/ui/inline-status-badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@easyssh/app/components/ui/dropdown-menu"
import { LogTimestamp } from "@easyssh/app/components/logs/log-table-parts"
import { useConfirmDialog } from "@easyssh/app/hooks/use-confirm-dialog"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import {
  desktopMCPApi,
  isClientActive,
  isClientExpiringSoon,
  type DesktopMCPClient,
  type MCPPermissionMode,
} from "../adapters/desktop-mcp-api"
import {
  formatClientScopeSummary,
  mapClientStatusTone,
  permissionModeBadgeVariant,
} from "./mcp-helpers"

type StatusFilter = "all" | "connected" | "active" | "disabled" | "expiring" | "inactive"

export function MCPClientList({
  clients,
  onCreate,
  onEdit,
  onConfigure,
  onViewPermissions,
  onViewCredential,
}: {
  clients: DesktopMCPClient[]
  onCreate: () => void
  onEdit: (client: DesktopMCPClient) => void
  onConfigure: (client: DesktopMCPClient) => void
  onViewPermissions: (client: DesktopMCPClient) => void
  onViewCredential: (client: DesktopMCPClient, rotatedCredential?: string) => void
}) {
  const { t } = useTranslation("desktopMcp")
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [query, setQuery] = useState("")
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("all")
  const [modeFilter, setModeFilter] = useState<"all" | MCPPermissionMode>("all")
  const [busyId, setBusyId] = useState<string | null>(null)
  const searchInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.key !== "/" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229 ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return
      }
      if (document.querySelector("[data-slot='dialog-content'], [role='dialog'], [role='alertdialog']")) return
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)) return
      event.preventDefault()
      searchInputRef.current?.focus()
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [])

  const invalidateClients = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.clients }),
      queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status }),
      queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.integrations }),
    ])
  }

  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return clients.filter((client) => {
      if (modeFilter !== "all" && client.permission_mode !== modeFilter) return false

      const active = isClientActive(client)
      const expiring = isClientExpiringSoon(client)
      if (statusFilter === "connected" && client.connection_status !== "connected") return false
      if (statusFilter === "active" && !active) return false
      if (statusFilter === "disabled" && (client.revoked || client.enabled)) return false
      if (statusFilter === "expiring" && !expiring) return false
      if (statusFilter === "inactive" && active) return false

      if (!needle) return true
      const searchable = [
        client.name,
        client.client_app,
        client.credential_prefix,
        ...(client.scope.tags ?? []),
        ...(client.scope.group_ids ?? []),
      ]
      return searchable.some((value) => value?.toLowerCase().includes(needle))
    })
  }, [clients, modeFilter, query, statusFilter])

  const handleToggleEnabled = async (client: DesktopMCPClient, enabled: boolean) => {
    if (busyId) return
    setBusyId(client.id)
    try {
      await desktopMCPApi.setClientEnabled(client.id, enabled)
      await invalidateClients()
      toast.success(
        t(enabled ? "clients.toggleEnabledToast" : "clients.toggleDisabledToast", {
          name: client.name,
        }),
      )
    } catch (error) {
      toast.error(getErrorMessage(error, t("clients.toggleFailed")))
    } finally {
      setBusyId(null)
    }
  }

  const handleRegenerate = async (client: DesktopMCPClient) => {
    if (
      busyId ||
      !(await confirm({
        title: t("clients.regenerateTitle", { name: client.name }),
        description: t("clients.regenerateDescription"),
        confirmText: t("clients.regenerateConfirm"),
      }))
    ) {
      return
    }
    setBusyId(client.id)
    try {
      const result = await desktopMCPApi.regenerateClientCredential(client.id)
      await invalidateClients()
      toast.success(t("clients.regenerateSuccess"))
      onViewCredential(client, result.credential)
    } catch (error) {
      toast.error(getErrorMessage(error, t("clients.regenerateFailed")))
    } finally {
      setBusyId(null)
    }
  }

  const handleRevoke = async (client: DesktopMCPClient) => {
    if (
      busyId ||
      !(await confirm({
        title: t("clients.revokeTitle", { name: client.name }),
        description: t("clients.revokeDescription"),
        confirmText: t("clients.revokeConfirm"),
        variant: "destructive",
      }))
    ) {
      return
    }
    setBusyId(client.id)
    try {
      await desktopMCPApi.revokeClient(client.id)
      await invalidateClients()
      toast.success(t("clients.revokeSuccess", { name: client.name }))
    } catch (error) {
      toast.error(getErrorMessage(error, t("clients.revokeFailed")))
    } finally {
      setBusyId(null)
    }
  }

  const handleDelete = async (client: DesktopMCPClient) => {
    if (
      busyId ||
      !(await confirm({
        title: t("clients.deleteTitle", { name: client.name }),
        description: t("clients.deleteDescription"),
        confirmText: t("clients.deleteConfirm"),
        variant: "destructive",
      }))
    ) {
      return
    }
    setBusyId(client.id)
    try {
      await desktopMCPApi.deleteClient(client.id)
      await invalidateClients()
      toast.success(t("clients.deleteSuccess", { name: client.name }))
    } catch (error) {
      toast.error(getErrorMessage(error, t("clients.deleteFailed")))
    } finally {
      setBusyId(null)
    }
  }

  if (clients.length === 0) {
    return (
      <div className="flex flex-1 flex-col items-center justify-center gap-3 py-14 text-center">
        <div className="flex size-10 items-center justify-center rounded-full bg-muted text-muted-foreground">
          <KeyRound className="size-5" />
        </div>
        <div className="max-w-md space-y-1">
          <p className="text-sm font-medium text-foreground">{t("clients.emptyTitle")}</p>
          <p className="text-xs leading-5 text-muted-foreground">{t("clients.emptyDescription")}</p>
        </div>
        <Button type="button" size="sm" onClick={onCreate}>
          <Plus className="size-4" />
          {t("clients.create")}
        </Button>
      </div>
    )
  }

  return (
    <div className="@container/clients flex min-h-0 flex-1 flex-col gap-3">
      {confirmDialog}

      {/* Filter toolbar */}
      <div className="flex shrink-0 flex-wrap items-center gap-2">
        <SearchInput
          ref={searchInputRef}
          className="h-8 flex-1 basis-52 sm:max-w-xs"
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          placeholder={t("clients.searchPlaceholder")}
          aria-label={t("clients.searchPlaceholder")}
        />
        <Select
          value={statusFilter}
          onValueChange={(value) => setStatusFilter(value as StatusFilter)}
        >
          <SelectTrigger size="sm" aria-label={t("clients.filterStatus")} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("clients.allStatuses")}</SelectItem>
            <SelectItem value="connected">{t("clients.status.connected")}</SelectItem>
            <SelectItem value="active">{t("clients.status.idle")}</SelectItem>
            <SelectItem value="disabled">{t("clients.status.disabled")}</SelectItem>
            <SelectItem value="expiring">{t("clients.expiringSoon")}</SelectItem>
            <SelectItem value="inactive">
              {t("clients.status.expired")} / {t("clients.status.revoked")}
            </SelectItem>
          </SelectContent>
        </Select>
        <Select
          value={modeFilter}
          onValueChange={(value) => setModeFilter(value as "all" | MCPPermissionMode)}
        >
          <SelectTrigger size="sm" aria-label={t("clients.filterMode")} className="w-36">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">{t("clients.allModes")}</SelectItem>
            <SelectItem value="read_only">{t("modes.read_only.label")}</SelectItem>
            <SelectItem value="ask">{t("modes.ask.label")}</SelectItem>
            <SelectItem value="full_control">{t("modes.full_control.label")}</SelectItem>
          </SelectContent>
        </Select>
      </div>

      {rows.length === 0 ? (
        <div className="flex flex-wrap items-center justify-center gap-2 py-12 text-sm text-muted-foreground">
          <span>{t("clients.noMatch")}</span>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => {
              setQuery("")
              setStatusFilter("all")
              setModeFilter("all")
            }}
          >
            {t("clients.clearFilters")}
          </Button>
        </div>
      ) : (
        <ListScroll
          outside
          className="min-h-40 grow basis-0"
          contentClassName="divide-y divide-divider"
        >
          {rows.map((client) => {
            const active = isClientActive(client)
            const expiring = isClientExpiringSoon(client)
            const expired = client.connection_status === "expired"
            const canToggle = !client.revoked && !expired
            const scopeSummary = formatClientScopeSummary(client, t)
            const isBusy = busyId === client.id

            return (
              <article
                key={client.id}
                aria-busy={isBusy}
                className="grid items-center gap-3 py-3.5 @4xl/clients:grid-cols-[minmax(0,1.15fr)_minmax(0,1.65fr)_auto]"
              >
                {/* Identity & status */}
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="max-w-full truncate text-sm font-medium text-foreground" title={client.name}>
                      {client.name}
                    </h3>
                    {client.client_app ? (
                      <Badge variant="outline" className="h-5 px-1.5 text-[11px] font-normal text-muted-foreground">
                        {t(`setup.clients.${client.client_app}`)}
                      </Badge>
                    ) : null}
                    <InlineStatusBadge
                      status={mapClientStatusTone(client.connection_status)}
                      label={t(`clients.status.${client.connection_status}`)}
                    />
                    {expiring ? (
                      <Badge variant="warning" className="h-5 px-1.5 text-[11px] font-normal">
                        {t("clients.expiringSoon")}
                      </Badge>
                    ) : null}
                  </div>
                  <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted-foreground">
                    <button
                      type="button"
                      onClick={() => onViewPermissions(client)}
                      className="max-w-full truncate text-left hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring"
                      title={scopeSummary}
                    >
                      {scopeSummary}
                    </button>
                    {client.credential_prefix ? (
                      <code className="font-mono text-[11px] text-muted-foreground/80">
                        {client.credential_prefix}
                      </code>
                    ) : null}
                  </div>
                </div>

                {/* Metadata grid: mode, expiry, last used */}
                <dl className="grid min-w-0 grid-cols-3 gap-3 text-xs leading-5 tabular-nums">
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("clients.columns.mode")}</dt>
                    <dd className="mt-0.5">
                      <Badge
                        variant={permissionModeBadgeVariant(client.permission_mode)}
                        className="font-normal"
                      >
                        {t(`modes.${client.permission_mode}.short`)}
                      </Badge>
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("clients.columns.expiry")}</dt>
                    <dd className={expiring ? "mt-0.5 text-caution" : "mt-0.5 text-foreground"}>
                      {client.expires_at ? (
                        <LogTimestamp value={client.expires_at} inline />
                      ) : (
                        t("clients.permanent")
                      )}
                    </dd>
                  </div>
                  <div className="min-w-0">
                    <dt className="text-muted-foreground">{t("clients.columns.lastUsed")}</dt>
                    <dd className="mt-0.5 text-foreground">
                      {client.last_used_at ? (
                        <LogTimestamp value={client.last_used_at} inline />
                      ) : (
                        <span className="text-muted-foreground">{t("clients.neverUsed")}</span>
                      )}
                    </dd>
                  </div>
                </dl>

                {/* Row actions */}
                <div className="flex flex-wrap items-center gap-1.5 @4xl/clients:justify-end">
                  <Switch
                    checked={client.enabled && !client.revoked}
                    disabled={!canToggle || isBusy}
                    aria-label={
                      (client.enabled ? t("clients.actions.disable") : t("clients.actions.enable")) +
                      " · " +
                      client.name
                    }
                    title={client.enabled ? t("clients.actions.disable") : t("clients.actions.enable")}
                    onCheckedChange={(checked) => void handleToggleEnabled(client, checked)}
                  />
                  {active ? (
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      className="h-8"
                      disabled={isBusy}
                      onClick={() => onConfigure(client)}
                    >
                      <Plug className="size-3.5" />
                      {t("clients.actions.setup")}
                    </Button>
                  ) : null}
                  {!client.revoked ? (
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon-sm"
                      disabled={isBusy}
                      title={t("clients.actions.edit")}
                      aria-label={t("clients.actions.edit") + " · " + client.name}
                      onClick={() => onEdit(client)}
                    >
                      <Pencil className="size-3.5" />
                    </Button>
                  ) : null}
                  <DropdownMenu modal={false}>
                    <DropdownMenuTrigger asChild>
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        disabled={isBusy}
                        aria-label={t("clients.actions.more") + " · " + client.name}
                      >
                        <MoreHorizontal className="size-4" />
                      </Button>
                    </DropdownMenuTrigger>
                    <DropdownMenuContent align="end" className="w-48">
                      <DropdownMenuItem onSelect={() => onViewPermissions(client)}>
                        <Shield className="size-4" />
                        <span>{t("clients.actions.viewPermissions")}</span>
                      </DropdownMenuItem>
                      {!client.revoked ? (
                        <DropdownMenuItem onSelect={() => onViewCredential(client)}>
                          <Eye className="size-4" />
                          <span>{t("clients.actions.viewCredential")}</span>
                        </DropdownMenuItem>
                      ) : null}
                      {!client.revoked && !expired ? (
                        <DropdownMenuItem onSelect={() => void handleRegenerate(client)}>
                          <RefreshCw className="size-4" />
                          <span>{t("clients.actions.regenerate")}</span>
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuSeparator />
                      {!client.revoked ? (
                        <DropdownMenuItem
                          variant="destructive"
                          onSelect={() => void handleRevoke(client)}
                        >
                          <Ban className="size-4" />
                          <span>{t("clients.actions.revoke")}</span>
                        </DropdownMenuItem>
                      ) : null}
                      <DropdownMenuItem
                        variant="destructive"
                        onSelect={() => void handleDelete(client)}
                      >
                        <Trash2 className="size-4" />
                        <span>{t("clients.actions.delete")}</span>
                      </DropdownMenuItem>
                    </DropdownMenuContent>
                  </DropdownMenu>
                </div>
              </article>
            )
          })}
        </ListScroll>
      )}

      {/* Quiet security boundary notice */}
      <p className="flex shrink-0 items-center gap-1.5 pt-1 text-xs text-muted-foreground">
        <Lock className="size-3.5 shrink-0" aria-hidden="true" />
        <span>{t("clients.securityNotice")}</span>
      </p>
    </div>
  )
}
