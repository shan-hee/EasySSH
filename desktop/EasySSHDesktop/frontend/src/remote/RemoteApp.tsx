import type { AIAssistantWorkspaceAdapters } from "@easyssh/app/components/ai-agent/ai-assistant-workspace-view"
import { dockerApi } from "@easyssh/app/lib/api/docker"
import { serversApi } from "@easyssh/app/lib/api/servers"
import { taskCenterApi } from "@easyssh/app/lib/api/task-center"
import { getAIConfig } from "@easyssh/app/lib/api/ai-config"
import {
  cancelAISession,
  createAISession,
  deleteAIMessage,
  deleteAISession,
  getAISession,
  getAITaskFile,
  getLatestAISession,
  listAISessions,
  renameAISession,
  updateAIMessage,
} from "@easyssh/app/lib/api/ai-agent"
import { getApiUrl } from "@easyssh/app/lib/api-client"
import { fetchAIChatStream } from "@easyssh/app/lib/ai-agent/stream-transport"
import { remoteAccessContext } from "./remote-context"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Window } from "@wailsio/runtime"
import { ThemeProvider } from "@easyssh/app/components/theme-provider"
import { QueryProvider } from "@easyssh/app/providers/query-provider"
import { StaticSystemConfigProvider } from "@easyssh/app/contexts/system-config-context"
import { AccessWorkspace } from "@easyssh/app/components/sharing/access-workspace"
import { Button } from "@easyssh/app/components/ui/button"
import { Toaster } from "@easyssh/app/components/ui/sonner"
import {
  createWorkspaceAdapters,
  createWorkspaceI18nAdapter,
  createWorkspaceNotifierAdapter,
  createBrowserWorkspacePreferenceAdapter,
} from "@easyssh/app/lib/session/workspace-adapters"
import { installPlatformTransport } from "@easyssh/app/contracts/platform-transport"
import { toast } from "sonner"
import * as Remote from "../../bindings/github.com/easyssh/easyssh-desktop/internal/app/desktopremoteworkspaceservice"
import type { DesktopRemoteWorkspaceContext } from "../../bindings/github.com/easyssh/easyssh-desktop/internal/app/models"
import { remoteTransport, setRemoteAvailable } from "./remote-transport"
import { RemoteWebSocket } from "./remote-socket"
import { closeRemoteStreams } from "./remote-stream"
import { remoteFileApi } from "./remote-file-api"
import { useRemoteTransfers } from "./remote-transfers"
import { createRemoteDesktopSocket } from "./remote-desktop-socket"

const remoteAIAdapters: AIAssistantWorkspaceAdapters = {
  aiConfig: { getAIConfig, waitForAuth: true },
  aiSession: {
    getTaskFile: getAITaskFile,
    getSession: getAISession,
    getLatestSession: getLatestAISession,
    createSession: createAISession,
    updateMessage: ({ session_id, message_id, ...input }) => updateAIMessage(session_id, message_id, input),
    deleteMessage: ({ session_id, message_id }) => deleteAIMessage(session_id, message_id),
    cancelSession: cancelAISession,
    deleteSession: deleteAISession,
    chatStream: {
      fetch: fetchAIChatStream,
      getUrl: (sessionId) => getApiUrl(`/ai/sessions/${sessionId}/chat`),
    },
  },
  servers: serversApi,
  listAISessions,
  renameAISession,
  deleteAISession,
}

installPlatformTransport(remoteTransport)
export default function RemoteApp() {
  const { t } = useTranslation("sharing")
  const [context, setContext] = useState<DesktopRemoteWorkspaceContext | null>(
    null,
  )
  const [error, setError] = useState<"ended" | "reopen" | null>(null)
  const [loading, setLoading] = useState(true)
  const request = useRef(0)
  const refresh = useCallback(async () => {
    const current = ++request.current
    setLoading(true)
    try {
      const value = await Remote.Context()
      if (current !== request.current) return
      remoteAccessContext(value.access)
      setRemoteAvailable(true)
      setContext(value)
      setError(null)
    } catch (e) {
      if (current !== request.current) return
      setError("reopen")
      setRemoteAvailable(false)
      setContext(null)
      await closeRemoteStreams()
      throw e
    } finally {
      if (current === request.current) setLoading(false)
    }
  }, [])
  useEffect(
    () =>
      remoteTransport.subscribeCredentials(() => {
        if (remoteTransport.hasCredentials()) return
        setContext(null)
        request.current++
        setLoading(false)
        setError("ended")
        void closeRemoteStreams()
      }),
    [],
  )
  useEffect(() => {
    void refresh().catch(() => undefined)
    return () => {
      request.current++
      void closeRemoteStreams()
    }
  }, [refresh])
  return (
    <ThemeProvider defaultTheme="light" enableSystem disableTransitionOnChange>
      <QueryProvider key={context?.access.actor.session_id ?? "unavailable"}>
        <StaticSystemConfigProvider workspaceReady={!!context}>
          {context ? (
            <RemoteWorkspace context={context} refresh={refresh} />
          ) : (
            <main className="workspace-gutters grid min-h-dvh place-items-center py-8">
              <section className="w-full max-w-md space-y-4" aria-busy={loading}>
                <p className="text-sm font-medium text-muted-foreground">EasySSH</p>
                <h1 className="text-xl font-semibold" role="status">{t(loading ? "opening" : "unavailable")}</h1>
                {error && <p role="alert" className="text-sm leading-6 text-muted-foreground">{t(error)}</p>}
                <div className="flex flex-wrap gap-2">
                  {error && (
                    <Button disabled={loading} onClick={() => void refresh().catch(() => undefined)}>
                      {t("refresh")}
                    </Button>
                  )}
                  <Button variant="outline" onClick={() => void Window.Close()}>
                    {t("close")}
                  </Button>
                </div>
              </section>
            </main>
          )}
        </StaticSystemConfigProvider>
      </QueryProvider>
      <Toaster />
    </ThemeProvider>
  )
}
function RemoteWorkspace({
  context,
  refresh,
}: {
  context: DesktopRemoteWorkspaceContext
  refresh: () => Promise<void>
}) {
  const { t: common } = useTranslation("common"),
    { t: terminal } = useTranslation("terminal"),
    { t: sftp } = useTranslation("sftp"),
    { t } = useTranslation("sharing")
  const transfers = useRemoteTransfers()
  const adapters = useMemo(
    () =>
      createWorkspaceAdapters({
        apiClient: {
          remoteDesktopSocket: createRemoteDesktopSocket,
          sftp: remoteFileApi,
          docker: dockerApi,
          terminal: {
            WebSocketCtor: RemoteWebSocket,
            createWebSocketUrl: (r) =>
              `remote://terminal?${new URLSearchParams({ serverId: r.serverId, cols: String(r.cols), rows: String(r.rows) })}`,
          },
          monitor: {
            WebSocketCtor: RemoteWebSocket,
            createAuthTicket: async () => "native",
            createWebSocketUrl: (r) =>
              `remote://monitor?${new URLSearchParams({ serverId: r.serverId, interval: String(r.interval) })}`,
          },
        },
        authTicketProvider: async () => "native",
        i18n: createWorkspaceI18nAdapter({ common, terminal, sftp }),
        notifier: createWorkspaceNotifierAdapter(toast),
        preferences: createBrowserWorkspacePreferenceAdapter({
          storage: sessionStorage,
          keyPrefix: `remote:${context.workspace.id}:`,
        }),
        transferManager: transfers.manager,
        taskTracker: { api: taskCenterApi },
      }),
    [common, terminal, sftp, context.workspace.id, transfers.manager],
  )
  return (
    <AccessWorkspace
      desktop
      context={remoteAccessContext(context.access)}
      adapters={adapters}
      aiAdapters={remoteAIAdapters}
      tasks={taskCenterApi}
      loadServer={serversApi.getById}
      refresh={refresh}
      fileActions={(resource, path) =>
        resource.actions.includes("files.upload")
          ? transfers.upload(resource.id, path, resource.actions.includes("files.write"))
          : null
      }
      header={
        <>
          <span
            className="min-w-0 max-w-60 truncate text-xs text-muted-foreground"
            title={context.workspace.origin}
          >
            {context.workspace.origin}
          </span>
          {transfers.panel}
          <Button size="sm" variant="ghost" onClick={() => void Window.Close()}>
            {t("close")}
          </Button>
        </>
      }
    />
  )
}
