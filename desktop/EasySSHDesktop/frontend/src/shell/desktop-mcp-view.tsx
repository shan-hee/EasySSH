import { useEffect, useState } from "react"
import { useQuery, useQueryClient } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import type { Locale } from "@easyssh/app/i18n"
import { DashboardPageContent } from "@easyssh/app/components/dashboard-page-content"
import { PageLoading } from "@easyssh/app/components/page-loading"
import { Button } from "@easyssh/app/components/ui/button"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@easyssh/app/components/ui/tabs"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import {
  DESKTOP_MCP_EVENTS,
  desktopMCPApi,
  subscribeDesktopMCPEvent,
  type DesktopMCPClient,
  type DesktopMCPStatus,
} from "../adapters/desktop-mcp-api"
import { DesktopPageContent, DesktopWebViewShell } from "./desktop-view-shell"
import { MCPServiceBar } from "../mcp/mcp-service-bar"
import { MCPClientList } from "../mcp/mcp-client-list"
import { MCPClientSetupPanel } from "../mcp/mcp-client-setup"
import { MCPToolCatalogPanel } from "../mcp/mcp-tool-catalog"
import { MCPActivityPanel } from "../mcp/mcp-activity-panel"
import { MCPClientDialog } from "../mcp/mcp-client-dialog"
import { MCPClientPermissionsDialog } from "../mcp/mcp-client-permissions-dialog"
import {
  MCPClientCredentialDialog,
  type ShownDesktopMCPCredential,
} from "../mcp/mcp-client-credential-dialog"
import { MCPClientSetupDialog } from "../mcp/mcp-client-setup-dialog"
import { useDesktopMCPApprovals } from "../mcp/mcp-approval-context"

type MCPTab = "clients" | "setup" | "tools" | "activity"

export function DesktopMCPView({
  locale,
  onOpenTask,
  onOpenActivityLogs,
}: {
  locale: Locale
  onOpenTask: (taskId?: string) => void
  onOpenActivityLogs: () => void
}) {
  return (
    <DesktopWebViewShell locale={locale}>
      <DesktopPageContent scrollable={false}>
        <DesktopMCPViewInner
          onOpenTask={onOpenTask}
          onOpenActivityLogs={onOpenActivityLogs}
        />
      </DesktopPageContent>
    </DesktopWebViewShell>
  )
}

function DesktopMCPViewInner({
  onOpenTask,
  onOpenActivityLogs,
}: {
  onOpenTask: (taskId?: string) => void
  onOpenActivityLogs: () => void
}) {
  const { t } = useTranslation("desktopMcp")
  const queryClient = useQueryClient()
  const approvals = useDesktopMCPApprovals()

  const [activeTab, setActiveTab] = useState<MCPTab>("clients")
  const [clientDialogOpen, setClientDialogOpen] = useState(false)
  const [editingClient, setEditingClient] = useState<DesktopMCPClient | null>(null)
  const [viewingClient, setViewingClient] = useState<DesktopMCPClient | null>(null)
  const [shownCredential, setShownCredential] = useState<ShownDesktopMCPCredential | null>(null)
  const [configuringClient, setConfiguringClient] = useState<DesktopMCPClient | null>(null)

  const statusQuery = useQuery({
    queryKey: queryKeys.desktopMcp.status,
    queryFn: desktopMCPApi.getStatus,
    refetchInterval: 30_000,
  })

  const clientsQuery = useQuery({
    queryKey: queryKeys.desktopMcp.clients,
    queryFn: desktopMCPApi.listClients,
    refetchInterval: 30_000,
  })

  // Keep status, clients, and integrations synced with backend push events.
  useEffect(() => {
    const unsubStatus = subscribeDesktopMCPEvent<DesktopMCPStatus>(
      DESKTOP_MCP_EVENTS.statusChanged,
      (next) => {
        if (next?.settings) {
          queryClient.setQueryData(queryKeys.desktopMcp.status, next)
        } else {
          void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status })
        }
      },
    )
    const unsubClients = subscribeDesktopMCPEvent(DESKTOP_MCP_EVENTS.clientsChanged, () => {
      void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.clients })
      void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.status })
    })
    const unsubIntegrations = subscribeDesktopMCPEvent(
      DESKTOP_MCP_EVENTS.integrationsChanged,
      () => {
        void queryClient.invalidateQueries({ queryKey: queryKeys.desktopMcp.integrations })
      },
    )
    return () => {
      unsubStatus()
      unsubClients()
      unsubIntegrations()
    }
  }, [queryClient])

  const clients = clientsQuery.data ?? []
  const executablePath = statusQuery.data?.executable_path ?? ""
  const pendingCount = Math.max(
    approvals.pendingCount,
    statusQuery.data?.pending_approvals ?? 0,
  )

  const openCreateDialog = () => {
    setEditingClient(null)
    setClientDialogOpen(true)
  }

  const openEditDialog = (client: DesktopMCPClient) => {
    setEditingClient(client)
    setClientDialogOpen(true)
  }

  return (
    <>
      <DashboardPageContent className="workspace-constrained min-h-0 flex-1 overflow-y-auto scrollbar-custom">
        <MCPServiceBar
          status={statusQuery.data}
          loading={statusQuery.isPending}
          error={statusQuery.isError ? statusQuery.error : null}
          pendingApprovalsCount={pendingCount}
          onRetry={() => void statusQuery.refetch()}
          onStatusUpdated={(next) => {
            queryClient.setQueryData(queryKeys.desktopMcp.status, next)
          }}
          onCreateClient={openCreateDialog}
          onOpenApprovals={() => approvals.openApprovals()}
        />

        <Tabs
          value={activeTab}
          onValueChange={(value) => {
            if (value === "clients" || value === "setup" || value === "tools" || value === "activity") {
              setActiveTab(value)
            }
          }}
          className="flex min-h-72 min-w-0 flex-1 flex-col gap-4"
        >
          <TabsList variant="underline">
            <TabsTrigger value="clients">{t("tabs.clients")}</TabsTrigger>
            <TabsTrigger value="setup">{t("tabs.setup")}</TabsTrigger>
            <TabsTrigger value="tools">{t("tabs.tools")}</TabsTrigger>
            <TabsTrigger value="activity">{t("tabs.activity")}</TabsTrigger>
          </TabsList>

          <TabsContent value="clients" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex">
            {clientsQuery.isPending ? (
              <PageLoading className="min-h-0 py-12" />
            ) : clientsQuery.isError ? (
              <div role="alert" className="flex flex-wrap items-center gap-3 py-4 text-sm text-destructive">
                <span>{t("service.loadFailed")}</span>
                <Button variant="outline" size="sm" onClick={() => void clientsQuery.refetch()}>
                  {t("service.retry")}
                </Button>
              </div>
            ) : (
              <MCPClientList
                clients={clients}
                onCreate={openCreateDialog}
                onEdit={openEditDialog}
                onConfigure={setConfiguringClient}
                onViewPermissions={setViewingClient}
                onViewCredential={(client, rotatedCredential) =>
                  setShownCredential({ client, rotatedCredential })
                }
              />
            )}
          </TabsContent>

          <TabsContent value="setup" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex">
            <MCPClientSetupPanel
              clients={clients}
              executablePath={executablePath}
              onCreateClient={openCreateDialog}
            />
          </TabsContent>

          <TabsContent value="tools" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex">
            <MCPToolCatalogPanel />
          </TabsContent>

          <TabsContent value="activity" className="mt-0 min-h-0 flex-1 flex-col data-[state=active]:flex">
            <MCPActivityPanel
              clients={clients}
              onOpenTask={onOpenTask}
              onOpenActivityLogs={onOpenActivityLogs}
            />
          </TabsContent>
        </Tabs>
      </DashboardPageContent>

      <MCPClientDialog
        open={clientDialogOpen}
        editing={editingClient}
        executablePath={executablePath}
        onOpenChange={(open) => {
          setClientDialogOpen(open)
          if (!open) setEditingClient(null)
        }}
      />

      <MCPClientPermissionsDialog
        client={viewingClient}
        onClose={() => setViewingClient(null)}
        onEdit={openEditDialog}
      />

      <MCPClientCredentialDialog
        shown={shownCredential}
        executablePath={executablePath}
        onClose={() => setShownCredential(null)}
        onConfigure={setConfiguringClient}
      />

      <MCPClientSetupDialog
        client={configuringClient}
        allClients={clients}
        executablePath={executablePath}
        onClose={() => setConfiguringClient(null)}
      />
    </>
  )
}
