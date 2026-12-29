import { webAIAssistantAdapters, webAISettingsAdapter } from "./web-ai-adapters"
import { dockerApi } from "@/lib/api/docker"
import { opsContextApi } from "@/lib/api/ops-context"
import { scriptsApi } from "@/lib/api/scripts"
import { systemInfoApi } from "@/lib/api/system-info"

import { useEffect, useMemo, useRef } from "react"
import { KeyRound } from "lucide-react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import { Button } from "@/components/ui/button"
import { toast } from "@/components/ui/sonner"
import { SshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { defaultServerConnectionConfigsApi } from "@/components/servers/server-connection-configs"
import { serversApi, sftpApi, taskCenterApi } from "@/lib/api"
import { subscribeRealtimeEvents } from "@/lib/api/realtime-events"
import { workspaceAccessTicketProvider } from "@/lib/access-ticket"
import { createTerminalWorkspaceSessionControllerAdapter, createTerminalWorkspaceSessionStoreAdapter } from "@/stores/terminal-store"
import { createBrowserWorkspacePreferenceAdapter, createWorkspaceAdapters, createWorkspaceI18nAdapter, createWorkspaceNotifierAdapter, createWorkspaceSettingsAdapter } from "@/lib/session/workspace-adapters"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { useTranslation } from "react-i18next"
import { useSystemConfig } from "@/contexts/system-config-context"
import { WORKSPACE_CAPABILITY_PRESETS, createWorkspaceCapabilitiesFromRuntime, useRuntime } from "@/shell/runtime"
import { primaryCredentialMethod } from "@/lib/ssh-auth-methods"
import { ViewportWorkspaceTransition } from "@/components/viewport-workspace-transition"
import { Workbench } from "@/workbench/workbench"
import { useWorkbenchSessions } from "@/workbench/use-workbench-sessions"

function TerminalPageContent() {
  const { ready } = useAuthReady()
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { config: systemConfig } = useSystemConfig()
  const { runtime } = useRuntime()
  const { t: tCommon } = useTranslation("common")
  const { t } = useTranslation("terminal")
  const { t: tServers } = useTranslation("servers")
  const { t: tSftp } = useTranslation("sftp")
  const { t: tNav } = useTranslation("nav")
  const consumedServerIdRef = useRef<string | null>(null)
  const consumedSftpOpenRef = useRef(false)
  const serverIdFromSearch = searchParams.get("serverId")?.trim() ?? ""
  const shouldOpenSftpFromSearch = searchParams.get("sftpPicker") === "1"

  const workspaceCapabilities = useMemo(() => (
    createWorkspaceCapabilitiesFromRuntime(runtime, WORKSPACE_CAPABILITY_PRESETS.webTerminal)
  ), [runtime])
  const workbench = useWorkbenchSessions({
    canUseSftp: workspaceCapabilities.sftp !== false,
    inactiveReminderLimit: systemConfig?.tab_session?.inactive_minutes ?? 60,
  })
  const { openSftpPicker, createSftpTab, startConnection } = workbench

  const workspaceSessionStore = useMemo(() => createTerminalWorkspaceSessionStoreAdapter(), [])
  const workspaceSessionController = useMemo(() => createTerminalWorkspaceSessionControllerAdapter(), [])
  const workspacePreferences = useMemo(() => createBrowserWorkspacePreferenceAdapter(), [])
  const workspaceAdapters = useMemo(() => createWorkspaceAdapters({
    apiClient: {
      sftp: sftpApi,
      docker: dockerApi,
      scripts: scriptsApi,
      systemInfo: systemInfoApi,
      opsContext: {
        getForServer: opsContextApi.getForServer,
        openManager: (serverId: string) => navigate(`/dashboard/ops-context?target=${encodeURIComponent(`server:${serverId}`)}`),
      },
      terminal: {
          saveVerifiedCredential: ({ serverId, authMethod, secret, password, privateKey, privateKeyPassphrase }) => {
            const payload = {
              auth_method: authMethod,
              verified_connection_credential: true,
              private_key_passphrase: privateKeyPassphrase,
              ...(password !== undefined ? { password } : {}),
              ...(privateKey !== undefined ? { private_key: privateKey } : {}),
              ...(password === undefined && privateKey === undefined
                ? primaryCredentialMethod(authMethod) === "key"
                  ? { private_key: secret }
                  : { password: secret }
                : {}),
            }

          return serversApi.update(serverId, payload)
        },
      },
    },
    i18n: createWorkspaceI18nAdapter({
      common: tCommon,
      terminal: t,
      sftp: tSftp,
    }),
    notifier: createWorkspaceNotifierAdapter(toast),
    settings: createWorkspaceSettingsAdapter({
      sftp: {
        downloadExcludePatterns: systemConfig?.download_exclude_patterns,
      },
    }),
    preferences: workspacePreferences,
    authTicketProvider: workspaceAccessTicketProvider,
    taskTracker: {
      api: taskCenterApi,
      subscribeEvents: subscribeRealtimeEvents,
    },
    sessionStore: workspaceSessionStore,
    sessionController: workspaceSessionController,
  }), [navigate, tCommon, t, tSftp, systemConfig?.download_exclude_patterns, workspacePreferences, workspaceSessionController, workspaceSessionStore])

  useEffect(() => {
    if (!shouldOpenSftpFromSearch || serverIdFromSearch) {
      consumedSftpOpenRef.current = false
      return
    }
    if (!ready || consumedSftpOpenRef.current) return

    consumedSftpOpenRef.current = true
    openSftpPicker()
    const url = new URL(window.location.href)
    url.searchParams.delete("sftpPicker")
    navigate(`${url.pathname}${url.search}${url.hash}`, { replace: true })
  }, [navigate, openSftpPicker, ready, serverIdFromSearch, shouldOpenSftpFromSearch])

  const connectionActions = useRef({ startConnection, createSftpTab })
  connectionActions.current = { startConnection, createSftpTab }

  useEffect(() => {
    if (!serverIdFromSearch) {
      consumedServerIdRef.current = null
    }
  }, [serverIdFromSearch])

  useEffect(() => {
    if (!ready || !serverIdFromSearch) {
      return
    }
    if (consumedServerIdRef.current === serverIdFromSearch) {
      return
    }

    consumedServerIdRef.current = serverIdFromSearch
    let cancelled = false

    const cleanSearchParam = () => {
      if (typeof window === "undefined") {
        return
      }
      const url = new URL(window.location.href)
      if (url.searchParams.get("serverId")?.trim() !== serverIdFromSearch) return
      url.searchParams.delete("serverId")
      url.searchParams.delete("sftpPicker")
      navigate(`${url.pathname}${url.search}${url.hash}`, { replace: true })
    }

    const connectFromSearch = async () => {
      try {
        const server = await serversApi.getById(serverIdFromSearch)
        if (cancelled) {
          return
        }

        if (shouldOpenSftpFromSearch) connectionActions.current.createSftpTab(server)
        else connectionActions.current.startConnection(server)
        cleanSearchParam()
      } catch (error) {
        if (cancelled) return
        consumedServerIdRef.current = null
        console.error("Failed to connect server from quick access:", error)
        toast.error(tServers("toastLoadFailed"))
        cleanSearchParam()
      }
    }

    void connectFromSearch()

    return () => {
      cancelled = true
      if (consumedServerIdRef.current === serverIdFromSearch) {
        consumedServerIdRef.current = null
      }
    }
  }, [ready, navigate, serverIdFromSearch, shouldOpenSftpFromSearch, tServers])

  return (
    <SshWorkspace
      adapters={workspaceAdapters}
      capabilities={workspaceCapabilities}
      layout="web"
    >
      <Workbench
        onCloseServerCreation={ready && searchParams.get("addServer") === "1" ? () => {
          const next = new URLSearchParams(searchParams)
          next.delete("addServer")
          setSearchParams(next, { replace: true })
        } : undefined}
        enableVnc
        enableRdp
        aiAssistantAdapters={{ ...webAIAssistantAdapters, aiSettings: webAISettingsAdapter }}
        workbench={workbench}
        serverApi={defaultServerConnectionConfigsApi}
        serversReady={ready}
        serverToolbarActions={
          <Button variant="outline" size="sm" className="h-9" asChild>
            <Link to="/dashboard/ssh-keys" aria-label={tNav("sshKeys")}>
              <KeyRound className="size-4" />
              <span className="hidden sm:inline">{tNav("sshKeys")}</span>
            </Link>
          </Button>
        }
      />
    </SshWorkspace>
  )
}

/** Web 终端页：页头显示当前会话与活动，工作台在页面内留出边距。 */
export default function TerminalPage() {
  return (
    <ViewportWorkspaceTransition animate={false} className="md:overflow-visible">
      <TerminalPageContent />
    </ViewportWorkspaceTransition>
  )
}
