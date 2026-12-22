import { useEffect, useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import {
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  Plus,
  RefreshCw,
  Terminal,
  Wand2,
} from "lucide-react"
import { toast } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { InlineStatusBadge } from "@easyssh/app/components/ui/inline-status-badge"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@easyssh/app/components/ui/select"
import { LogTimestamp } from "@easyssh/app/components/logs/log-table-parts"
import { useCopyToClipboard } from "@easyssh/app/hooks/use-copy-to-clipboard"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { cn } from "@easyssh/app/lib/utils"
import {
  MCP_CLIENT_APPS,
  desktopMCPApi,
  isClientActive,
  type DesktopMCPClient,
  type DesktopMCPIntegrationStatus,
  type MCPClientAppId,
  type MCPIntegrationState,
} from "../adapters/desktop-mcp-api"
import { permissionModeBadgeVariant } from "./mcp-helpers"

function integrationTone(state: MCPIntegrationState): string {
  switch (state) {
    case "configured":
      return "success"
    case "needs_update":
      return "warning"
    case "not_configured":
      return "inactive"
    case "not_detected":
    default:
      return "inactive"
  }
}

export function MCPClientSetupPanel({
  clients,
  executablePath,
  initialApp = "codex",
  initialClientId,
  fixedClient,
  onCreateClient,
  compact = false,
}: {
  clients: DesktopMCPClient[]
  executablePath: string
  initialApp?: MCPClientAppId
  initialClientId?: string
  fixedClient?: boolean
  onCreateClient?: () => void
  compact?: boolean
}) {
  const { t } = useTranslation("desktopMcp")
  const queryClient = useQueryClient()
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 2000 })
  const activeClients = useMemo(() => clients.filter(isClientActive), [clients])

  const [selectedApp, setSelectedApp] = useState<MCPClientAppId>(initialApp)
  const [selectedClientId, setSelectedClientId] = useState<string>(
    initialClientId || activeClients[0]?.id || "",
  )
  const [revealed, setRevealed] = useState(false)
  const [configuring, setConfiguring] = useState(false)

  useEffect(() => {
    setSelectedApp(initialApp)
  }, [initialApp])

  useEffect(() => {
    if (!activeClients.some((client) => client.id === selectedClientId)) {
      setSelectedClientId(activeClients[0]?.id ?? "")
    }
  }, [activeClients, selectedClientId])

  const integrationsQuery = useQuery({
    queryKey: queryKeys.desktopMcp.integrations,
    queryFn: desktopMCPApi.listIntegrations,
    staleTime: 10_000,
  })

  const integrationByApp = useMemo(() => {
    const map = new Map<MCPClientAppId, DesktopMCPIntegrationStatus>()
    for (const item of integrationsQuery.data ?? []) {
      map.set(item.app, item)
    }
    return map
  }, [integrationsQuery.data])

  const currentIntegration = integrationByApp.get(selectedApp)
  const selectedClient = activeClients.find((c) => c.id === selectedClientId) ?? null

  const previewQuery = useQuery({
    queryKey: queryKeys.desktopMcp.configPreview(selectedApp, selectedClientId || "none"),
    queryFn: () => desktopMCPApi.getConfigPreview(selectedApp, selectedClientId),
    enabled: Boolean(selectedClientId),
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })

  const effectivePreview = previewQuery.isError ? undefined : previewQuery.data

  useEffect(() => {
    setRevealed(false)
  }, [selectedApp, selectedClientId])

  const supportsOneClick =
    selectedApp !== "generic" && (currentIntegration?.supports_one_click ?? false)
  const isAlreadyConfigured = currentIntegration?.status === "configured"
  const isNeedsUpdate = currentIntegration?.status === "needs_update"
  const displaySnippet = effectivePreview
    ? revealed ? effectivePreview.snippet : effectivePreview.masked_snippet
    : previewQuery.isError ? getErrorMessage(previewQuery.error, t("credentialDialog.loadFailed")) : ""

  const handleOneClickConfigure = async () => {
    if (!selectedClientId || configuring) return
    setConfiguring(true)
    try {
      await desktopMCPApi.configureIntegration(selectedApp, selectedClientId)
      await queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.integrations })
      toast.success(
        t("setup.configureSuccess", { client: t(`setup.clients.${selectedApp}`) }),
      )
    } catch (error) {
      toast.error(getErrorMessage(error, t("setup.configureFailed")))
    } finally {
      setConfiguring(false)
    }
  }

  const handleCopyConfig = () => {
    if (!effectivePreview) return
    void copyToClipboard(effectivePreview.snippet)
      .then(() => toast.success(t("setup.copiedConfig")))
      .catch(() => toast.error(t("setup.copyFailed")))
  }

  return (
    <div className={cn("grid min-h-0 min-w-0 flex-1 gap-5", !compact && "lg:grid-cols-[260px_minmax(0,1fr)]")}>
      {/* Left: Client selector */}
      <div className={cn("min-w-0", compact ? "flex flex-wrap gap-1.5" : "space-y-1")}>
        {MCP_CLIENT_APPS.map((app) => {
          const info = integrationByApp.get(app)
          const state: MCPIntegrationState =
            info?.status ?? (app === "generic" ? "not_configured" : "not_configured")
          const selected = selectedApp === app
          if (compact) {
            return (
              <button
                key={app}
                type="button"
                aria-pressed={selected}
                onClick={() => {
                  setSelectedApp(app)
                  setRevealed(false)
                }}
                className={cn(
                  "rounded-md border px-3 py-1.5 text-xs font-medium transition-colors",
                  selected
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                )}
              >
                {t(`setup.clients.${app}`)}
              </button>
            )
          }
          return (
            <button
              key={app}
              type="button"
              aria-current={selected ? "true" : undefined}
              onClick={() => {
                setSelectedApp(app)
                setRevealed(false)
              }}
              className={cn(
                "flex w-full items-center justify-between gap-2 rounded-lg px-3 py-2.5 text-left transition-colors",
                selected
                  ? "bg-surface-selected text-foreground"
                  : "text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm font-medium text-foreground">
                  {t(`setup.clients.${app}`)}
                </div>
                {info?.config_path ? (
                  <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground" title={info.config_path}>
                    {info.config_path}
                  </div>
                ) : null}
              </div>
              {app !== "generic" ? (
                <InlineStatusBadge
                  status={integrationTone(state)}
                  label={t(`setup.status.${state}`)}
                />
              ) : null}
            </button>
          )
        })}
      </div>

      {/* Right: Integration detail & config preview */}
      <div className="min-w-0 space-y-4">
        {/* Bound authorization selector */}
        {!fixedClient ? (
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-divider pb-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2.5">
              <span className="text-xs font-medium text-muted-foreground">
                {t("setup.bindAuthLabel")}
              </span>
              {activeClients.length > 0 ? (
                <Select value={selectedClientId} onValueChange={setSelectedClientId}>
                  <SelectTrigger className="h-8 min-w-48 max-w-full bg-background text-xs">
                    <SelectValue placeholder={t("setup.bindAuthPlaceholder")} />
                  </SelectTrigger>
                  <SelectContent>
                    {activeClients.map((client) => (
                      <SelectItem key={client.id} value={client.id}>
                        <span className="flex items-center gap-2">
                          <span className="truncate">{client.name}</span>
                          <span className="text-xs text-muted-foreground">
                            · {t(`modes.${client.permission_mode}.short`)}
                          </span>
                        </span>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex items-center gap-2 text-xs text-muted-foreground">
                  <span>{t("setup.noActiveAuth")}</span>
                  {onCreateClient ? (
                    <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={onCreateClient}>
                      <Plus className="size-3" />
                      {t("setup.createAuthNow")}
                    </Button>
                  ) : null}
                </div>
              )}
              {selectedClient ? (
                <Badge variant={permissionModeBadgeVariant(selectedClient.permission_mode)} className="font-normal">
                  {t(`modes.${selectedClient.permission_mode}.short`)}
                </Badge>
              ) : null}
            </div>

            {!compact ? (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-8 text-xs text-muted-foreground"
                disabled={integrationsQuery.isFetching}
                onClick={() => void integrationsQuery.refetch()}
              >
                <RefreshCw className={cn("size-3.5", integrationsQuery.isFetching && "animate-spin")} />
                {t("setup.refreshStatus")}
              </Button>
            ) : null}
          </div>
        ) : null}

        {/* Status & one-click configure strip */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/35 px-3.5 py-3">
          <div className="min-w-0 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-medium text-foreground">
                {t(`setup.clients.${selectedApp}`)}
              </span>
              {selectedApp !== "generic" && currentIntegration ? (
                <InlineStatusBadge
                  status={integrationTone(currentIntegration.status)}
                  label={t(`setup.status.${currentIntegration.status}`)}
                />
              ) : null}
            </div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
              {currentIntegration?.config_path || effectivePreview?.config_path ? (
                <span
                  className="max-w-full truncate font-mono"
                  title={currentIntegration?.config_path || effectivePreview?.config_path}
                >
                  {currentIntegration?.config_path || effectivePreview?.config_path}
                </span>
              ) : null}
              {currentIntegration?.bound_client_name ? (
                <span>
                  {t("setup.boundClient")}: {currentIntegration.bound_client_name}
                </span>
              ) : null}
              {currentIntegration?.configured_at ? (
                <span>
                  {t("setup.configuredAt")}:{" "}
                  <LogTimestamp value={currentIntegration.configured_at} inline />
                </span>
              ) : null}
            </div>
            {currentIntegration?.status_detail ? (
              <p className="text-xs text-caution">{currentIntegration.status_detail}</p>
            ) : null}
          </div>

          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {supportsOneClick ? (
              <Button
                type="button"
                size="sm"
                variant={isAlreadyConfigured ? "outline" : "default"}
                disabled={!selectedClientId || configuring}
                onClick={() => void handleOneClickConfigure()}
              >
                {configuring ? (
                  <Loader2 className="size-3.5 animate-spin" />
                ) : (
                  <Wand2 className="size-3.5" />
                )}
                {configuring
                  ? t("setup.configuring")
                  : isAlreadyConfigured || isNeedsUpdate
                    ? t("setup.reconfigure")
                    : t("setup.oneClickConfigure")}
              </Button>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant={supportsOneClick && !isAlreadyConfigured ? "outline" : "default"}
              disabled={!effectivePreview}
              onClick={handleCopyConfig}
            >
              {isCopied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
              {t("setup.copyConfig")}
            </Button>
          </div>
        </div>

        {/* Config snippet preview */}
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="inline-flex items-center gap-1.5 text-muted-foreground">
              <Terminal className="size-3.5" aria-hidden="true" />
              <span className="font-mono">{effectivePreview?.executable_path ?? executablePath}</span>
            </span>
            <div className="flex items-center gap-2">
              {selectedClientId ? (
                <span className="text-caution">{t("setup.copyIncludesSecret")}</span>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="h-7 gap-1 px-2 text-xs"
                disabled={!effectivePreview}
                aria-pressed={revealed}
                onClick={() => setRevealed((prev) => !prev)}
              >
                {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                {t(revealed ? "dialog.hide" : "dialog.reveal")}
              </Button>
            </div>
          </div>

          <pre
            tabIndex={0}
            className="scrollbar-custom max-h-64 overflow-auto whitespace-pre-wrap rounded-lg bg-surface-hover p-3.5 font-mono text-xs leading-5 text-foreground [overflow-wrap:anywhere]"
          >
            {displaySnippet}
          </pre>

          <p className="text-xs leading-5 text-muted-foreground">
            {t(`setup.hints.${selectedApp}`)}
          </p>
        </div>
      </div>
    </div>
  )
}
