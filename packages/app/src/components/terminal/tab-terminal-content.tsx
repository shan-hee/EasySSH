import { TERMINAL_MONITOR_INTERVAL_SECONDS } from "./terminal-settings"
import { SessionWorkspaceToolbar } from "@/components/tabs/session-workspace-toolbar"
/**
 * 单个页签的完整内容组件
 * 每个 TabsContent 渲染一个独立的 TabTerminalContent
 * 包含独立的 MonitorWebSocketProvider
 */

import React, { useEffect, useMemo, useState } from 'react'
import { MonitorWebSocketProvider } from './monitor/contexts/MonitorWebSocketContext'
import { MonitorSkeleton } from './monitor/components/MonitorSkeleton'
import { Button } from '@/components/ui/button'
import { TerminalToolbar, ToolMetric, type ToolDock } from "./terminal-toolbar"
import { DockerIcon } from "./docker/components/DockerIcon"
import { FolderOpen, Activity, Bot, Search, X, FileCode2, Globe, PanelsTopLeft } from 'lucide-react'
import { PageLoading } from '@/components/page-loading'
import { loadAiAssistantPanel, PreloadedAiAssistantPanel as AiAssistantPanel } from '@/lib/ai-assistant-preload'
import { NetworkLatencyPopover } from './network-latency-popover'
import { WebTerminal } from './web-terminal'
import {
  ConnectionParticles,
  type ConnectionParticlesPhase,
  type ConnectionParticlesStage,
} from './connection-particles'
import { FileManagerPanel } from './file-manager-panel'
import type { AIAssistantWorkspaceAdapters } from '@/components/ai-agent/ai-assistant-workspace-view'
import { DockerPanel } from './docker'
import { ScriptLibraryPanel } from './script-library-panel'
import { SystemToolsPanel } from './system-tools-panel'
import { useSessionContentHosts } from '@/components/tabs/session-content-host'
import { PanelActionsContext } from './terminal-panel-header'
import { useTerminalPanelLayout } from './use-terminal-panel-layout'
import { useSftpSession } from '@/hooks/useSftpSession'
import { cn } from '@/lib/utils'
import { terminalPanelKeys, terminalPanels, useTabUIStore } from '@/stores/tab-ui-store'
import { useSshWorkspace } from '@/components/ssh-workspace/ssh-workspace'
import { assertCompleteSftpSessionApi } from '@/lib/session/sftp-session-api'
import { formatHostPort } from "@/lib/server-utils"
import type { TerminalConnectionPhase, TerminalSession } from './types'
import {
  buildTerminalCompletionConfig,
  buildTerminalCompletionFetchOptions,
  resolveTerminalBoldFontWeight,
  buildTerminalCompletionProviderFlags,
  type TerminalSettings,
} from './terminal-settings'
import { mergeTransferTaskActions, type TransferTaskActions } from "@/lib/session/transfer-controller"
import { useTranslation } from "react-i18next"
import type { TerminalInputApi } from "./use-terminal-container-api"
import { useEffectiveThemeMode } from "@/hooks/use-effective-theme-mode"
import { getTerminalTheme } from "./terminal-themes"
import {
  resolveTerminalAppThemeMode,
  resolveTerminalThemeName,
} from "./use-terminal-renderer-settings"

const loadMonitorPanel = () => (
  import("./monitor/MonitorPanel").then((module) => ({ default: module.MonitorPanel }))
)
const MonitorPanel = React.lazy(loadMonitorPanel)

const DESKTOP_TERMINAL_LAYOUT_QUERY = '(min-width: 768px)'
const DEFAULT_TERMINAL_SFTP_INITIAL_PATH = '/root'
const BACKGROUND_WEBGL_HIBERNATE_DELAY_MS = 5_000

type InternalBackHandler = {
  handle: () => boolean | Promise<boolean>
}

const CONNECTION_PARTICLES_STAGES: Record<TerminalConnectionPhase, ConnectionParticlesStage> = {
  idle: "preparing",
  ticket: "preparing",
  ws_connecting: "transport",
  ssh_connecting: "session",
  authenticating: "auth",
  reconnecting: "reconnecting",
  ready: "connected",
  failed: "failed",
  closed: "failed",
}

// 连接动画下方展示的目标：用户名@地址，非默认端口时附带端口。
const formatConnectionTarget = (session: TerminalSession) => {
  if (!session.host) {
    return undefined
  }

  const host = session.port && session.port !== 22 ? formatHostPort(session.host, session.port) : session.host
  return `${session.username ? `${session.username}@` : ""}${host}`
}

const getConnectionExitPhase = (
  phase: TerminalConnectionPhase
): ConnectionParticlesPhase | null => {
  if (phase === "ready") {
    return "success"
  }

  if (phase === "failed" || phase === "closed") {
    return "failed"
  }

  return null
}

interface TabTerminalContentProps {
  session: TerminalSession
  isActive: boolean
  keyboardActive?: boolean
  settings: TerminalSettings
  chrome?: "full" | "toolbar" | "content"
  surface?: "normal" | "transparent"
  effectiveIsLoading: boolean
  onCommand: (sessionId: string, command: string) => void
  onConnectionPhaseChange?: (sessionId: string, phase: TerminalConnectionPhase) => void
  onAuthCancelled?: (sessionId: string) => void
  aiAssistantAdapters?: AIAssistantWorkspaceAdapters
  onInternalBackHandlerChange?: (
    sessionId: string,
    handler: InternalBackHandler | null
  ) => void
  onInternalBackAvailabilityChange?: (sessionId: string, available: boolean) => void
  onSftpPathChange?: (sessionId: string, path: string) => void
  initialSftpPath?: string
  sftpRefreshRequestVersion?: number
  externalTransfers?: TransferTaskActions
}

function TabTerminalContentComponent({
  session,
  isActive,
  keyboardActive = isActive,
  settings,
  chrome = "full",
  surface = "normal",
  effectiveIsLoading,
  onCommand,
  onConnectionPhaseChange,
  onAuthCancelled,
  aiAssistantAdapters,
  onInternalBackHandlerChange,
  onInternalBackAvailabilityChange,
  onSftpPathChange,
  initialSftpPath = DEFAULT_TERMINAL_SFTP_INITIAL_PATH,
  sftpRefreshRequestVersion = 0,
  externalTransfers,
}: TabTerminalContentProps) {
  const [sftpInternalBackHandler, setSftpInternalBackHandler] =
    useState<InternalBackHandler | null>(null)
  const [hasOpenedFileManager, setHasOpenedFileManager] = useState(false)
  const [hasOpenedAi, setHasOpenedAi] = useState(false)
  const [hasOpenedMonitor, setHasOpenedMonitor] = useState(false)
  // Reconnection keeps the existing scrollback readable.
  const [hasConnected, setHasConnected] = useState(session.connectionPhase === "ready")
  if (!hasConnected && session.connectionPhase === "ready") setHasConnected(true)
  const initialLoading = effectiveIsLoading && !hasConnected
  // 加载结束后连接动画继续播完成功/失败退场再卸载；重新进入加载时换 key 重置图标和动画状态。
  const [connectionRun, setConnectionRun] = useState(0)
  const [connectionExit, setConnectionExit] = useState<ConnectionParticlesPhase | null>(null)
  const [wasConnectionLoading, setWasConnectionLoading] = useState(initialLoading)
  if (wasConnectionLoading !== initialLoading) {
    setWasConnectionLoading(initialLoading)
    if (initialLoading) {
      setConnectionRun((run) => run + 1)
      setConnectionExit(null)
    } else {
      setConnectionExit(isActive ? getConnectionExitPhase(session.connectionPhase) : null)
    }
  }
  if (!isActive && connectionExit) setConnectionExit(null)
  const connectionParticlesPhase = initialLoading ? "connecting" : connectionExit
  const handleConnectionParticlesFinished = React.useCallback(() => setConnectionExit(null), [])
  const [sftpSessionInitialPath, setSftpSessionInitialPath] = useState(initialSftpPath)
  const terminalInputApiRef = React.useRef<TerminalInputApi | null>(null)
  const [hasTerminalInputApi, setHasTerminalInputApi] = useState(false)
  const lastSftpRefreshRequestVersionRef = React.useRef(sftpRefreshRequestVersion)
  const [isDesktopLayout, setIsDesktopLayout] = useState(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return true
    }

    return window.matchMedia(DESKTOP_TERMINAL_LAYOUT_QUERY).matches
  })

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') {
      return
    }

    const mediaQuery = window.matchMedia(DESKTOP_TERMINAL_LAYOUT_QUERY)
    const handleChange = () => setIsDesktopLayout(mediaQuery.matches)

    handleChange()
    mediaQuery.addEventListener('change', handleChange)

    return () => {
      mediaQuery.removeEventListener('change', handleChange)
    }
  }, [])

  const tabState = useTabUIStore(state => state.tabStates.get(session.id))
    ?? useTabUIStore.getState().getTabState(session.id)
  const setTabState = useTabUIStore((state) => state.setTabState)
  // Snapshot the initially visible monitor before a different split changes its preferred edge.
  React.useLayoutEffect(() => {
    if (session.type === "terminal" && !useTabUIStore.getState().tabStates.has(session.id)) {
      setTabState(session.id, {})
    }
  }, [session.id, session.type, setTabState])
  const workspace = useSshWorkspace()
  const {
    mode: effectiveAppTheme,
    version: effectiveThemeVersion,
    isGlassTheme,
  } = useEffectiveThemeMode()
  const workspaceCapabilities = workspace?.capabilities
  const workspaceTheme = workspace?.adapters.theme
  const isDesktopWorkspace = workspace?.layout === "desktop"
  const canUseSftpCapability = workspaceCapabilities?.sftp !== false
  const canUseMonitorCapability = workspaceCapabilities?.monitor !== false
  const canUseAiCapability = workspaceCapabilities?.ai !== false && !!aiAssistantAdapters
  const canUseDockerCapability = workspaceCapabilities?.docker !== false && !!workspace?.adapters.apiClient?.docker
  const canUseSystem = !workspaceCapabilities?.allowedActions && !!workspace?.adapters.apiClient?.systemInfo
  const canUseScripts = !workspaceCapabilities?.allowedActions && !!workspace?.adapters.apiClient?.scripts
  const [dockerCount, setDockerCount] = useState("--/--")
  const canShowLatency = canUseMonitorCapability

  const isMobileMonitorOpen = tabState.isMobileMonitorOpen
  const isTerminalSession = session.type === 'terminal'
  const isTerminalReady = session.connectionPhase === "ready"
  const hasReadyServer = isTerminalSession && isTerminalReady && !!session.serverId
  const canRenderInlinePanels = chrome === "full"
  const shouldRenderBody = chrome !== "toolbar"
  const canMountFileManager = shouldRenderBody && canUseSftpCapability && hasReadyServer
  const canMountAi = canRenderInlinePanels && canUseAiCapability && isActive && isTerminalSession && !effectiveIsLoading
  // Reserve the monitor track during connection so the terminal starts at its final size.
  const isDesktopMonitorOpen = canRenderInlinePanels && canUseMonitorCapability && isDesktopLayout &&
    tabState.isMonitorOpen && (effectiveIsLoading || hasReadyServer)

  const toolsAvailable = canRenderInlinePanels && isTerminalSession && isActive && !effectiveIsLoading
  const panelHost = useSessionContentHosts(terminalPanelKeys)
  const {
    layoutRef, gridStyle: panelGridStyle, placement: panelPlacement, shown, overlay,
    tabs: panelTabs, handles: panelResizeHandles, maximized, restore, switchPanel,
  } = useTerminalPanelLayout({
    enabled: isDesktopLayout && shouldRenderBody,
    controlsEnabled: isActive && !effectiveIsLoading,
    positions: {
      monitor: isDesktopMonitorOpen && tabState.monitorPosition,
      files: canMountFileManager && isActive && tabState.isFileManagerOpen && tabState.fileManagerPosition,
      docker: toolsAvailable && canUseDockerCapability && tabState.isDockerOpen && tabState.dockerPosition,
      scripts: toolsAvailable && canUseScripts && tabState.isScriptsOpen && tabState.scriptsPosition,
      system: toolsAvailable && canUseSystem && tabState.isSystemOpen && tabState.systemPosition,
      ai: canMountAi && tabState.isAiInputOpen && tabState.aiPosition,
    },
    recent: tabState.recentPanels,
    keyboardActive,
    onClose: key => setTabState(session.id, { [terminalPanels[key].open]: false }),
    onMove: (key, to) => setTabState(session.id, { [terminalPanels[key].position]: to }),
    onFocusTerminal: () => terminalInputApiRef.current?.focus(),
    onSelect: key => setTabState(session.id, { [terminalPanels[key].open]: true }),
    preferences: workspace?.adapters.preferences,
  })
  const toolDock = (key: "docker" | "scripts" | "system"): ToolDock => {
    const tool = terminalPanels[key]
    return {
      active: shown(key),
      position: tabState[tool.position],
      key,
      close: () => setTabState(session.id, { [tool.open]: false }),
    }
  }
  const shouldReserveInlineMonitor = shown("monitor")
  const isMonitorButtonActive = isDesktopLayout ? shouldReserveInlineMonitor : isMobileMonitorOpen
  const canUseFileManager = shown("files")
  const isFileManagerSessionActive = canMountFileManager && (canUseFileManager || hasOpenedFileManager)
  const canUseAi = shown("ai")
  const shouldMountAi = canMountAi && (canUseAi || hasOpenedAi)
  const shouldMountInlineMonitor =
    canRenderInlinePanels &&
    canUseMonitorCapability &&
    isDesktopLayout &&
    (isDesktopMonitorOpen || hasOpenedMonitor) &&
    hasReadyServer &&
    !!session.serverId
  const shouldReserveMobileMonitor =
    canRenderInlinePanels &&
    canUseMonitorCapability &&
    hasReadyServer &&
    isMobileMonitorOpen &&
    !isDesktopLayout
  const canUseMobileMonitor = isActive && shouldReserveMobileMonitor

  useEffect(() => {
    if (!hasReadyServer) {
      setHasOpenedMonitor(false)
    } else if (isDesktopMonitorOpen) {
      setHasOpenedMonitor(true)
    }
  }, [hasReadyServer, isDesktopMonitorOpen])

  useEffect(() => {
    if (!shouldReserveInlineMonitor || !isActive || !session.shouldConnect) return
    void loadMonitorPanel().catch((error) => console.error('Failed to preload monitor panel:', error))
  }, [isActive, session.shouldConnect, shouldReserveInlineMonitor])

  useEffect(() => {
    if (!canMountFileManager) {
      setHasOpenedFileManager(false)
      return
    }

    if (canUseFileManager) {
      setHasOpenedFileManager(true)
    }
  }, [canMountFileManager, canUseFileManager])

  useEffect(() => {
    if (!canMountAi) {
      setHasOpenedAi(false)
      return
    }
    if (canUseAi) {
      setHasOpenedAi(true)
    }
  }, [canMountAi, canUseAi])

  const workspaceSftpApi = workspace.adapters.apiClient.sftp
  if (isDesktopWorkspace) {
    assertCompleteSftpSessionApi(workspaceSftpApi, "Desktop terminal file manager")
  }
  const workspaceMonitorApi = workspace?.adapters.apiClient?.monitor
  if (isDesktopWorkspace && canUseMonitorCapability && !workspaceMonitorApi) {
    throw new Error("Desktop terminal monitor requires a desktop monitor api adapter")
  }
  const sftpTranslate = React.useMemo(
    () => workspace?.adapters.i18n
      ? ((key: string, params?: Record<string, string | number>) => (
          workspace.adapters.i18n.t("sftp", key, params)
        ))
      : undefined,
    [workspace?.adapters.i18n]
  )
  const sftpSessionOptions = React.useMemo(
    () => ({
      api: workspaceSftpApi,
      notifier: workspace?.adapters.notifier,
      t: sftpTranslate,
      transferManager: workspace?.adapters.transferManager,
      taskTracker: workspace?.adapters.taskTracker,
    }),
    [
      sftpTranslate,
      workspaceSftpApi,
      workspace?.adapters.notifier,
      workspace?.adapters.taskTracker,
      workspace?.adapters.transferManager,
    ]
  )

  const handleTerminalInputApiChange = React.useCallback((api: TerminalInputApi | null) => {
    terminalInputApiRef.current = api
    setHasTerminalInputApi(api !== null)
  }, [])
  const handleSessionCommand = React.useCallback((command: string) => {
    onCommand(session.id, command)
  }, [onCommand, session.id])
  const handleSessionConnectionPhaseChange = React.useCallback((phase: TerminalConnectionPhase) => {
    onConnectionPhaseChange?.(session.id, phase)
  }, [onConnectionPhaseChange, session.id])
  const handleSessionAuthCancelled = React.useCallback(() => {
    onAuthCancelled?.(session.id)
  }, [onAuthCancelled, session.id])
  const focusTerminal = React.useCallback(() => {
    if (!keyboardActive) return
    if (maximized) {
      restore()
      requestAnimationFrame(() => terminalInputApiRef.current?.focus())
    } else terminalInputApiRef.current?.focus()
  }, [keyboardActive, maximized, restore])
  const handleInsertTerminalText = React.useCallback((text: string) => {
    if (!keyboardActive || !isTerminalReady) return
    if (maximized) focusTerminal()
    terminalInputApiRef.current?.insertText(text)
  }, [keyboardActive, isTerminalReady, maximized, focusTerminal])
  const handleExecuteTerminalCommand = React.useCallback((command: string) => {
    if (!keyboardActive || !isTerminalReady) return
    if (maximized) focusTerminal()
    terminalInputApiRef.current?.executeCommand(command)
  }, [keyboardActive, isTerminalReady, maximized, focusTerminal])
  const handleApplyScript = React.useCallback((content: string, execute: boolean) => {
    if (!keyboardActive || !isTerminalReady || !terminalInputApiRef.current) return false
    terminalInputApiRef.current.applyScript(content, execute)
    return true
  }, [keyboardActive, isTerminalReady])
  const toggleMonitor = () => {
    setTabState(
      session.id,
      isDesktopLayout
        ? { isMonitorOpen: !shouldReserveInlineMonitor }
        : { isMobileMonitorOpen: !isMobileMonitorOpen }
    )
  }

  // 首次打开才加载；切换页签、收起面板和调整分屏时保留目录与编辑器。
  const sftpSession = useSftpSession(
    isFileManagerSessionActive && session.serverId
      ? session.serverId
      : '',
    sftpSessionInitialPath,
    sftpSessionOptions
  )

  useEffect(() => {
    if (isFileManagerSessionActive) {
      return
    }

    setSftpSessionInitialPath(initialSftpPath)
  }, [initialSftpPath, isFileManagerSessionActive])

  useEffect(() => {
    if (!isFileManagerSessionActive || !session.serverId) {
      return
    }

    onSftpPathChange?.(session.id, sftpSession.currentPath)
  }, [
    onSftpPathChange,
    session.id,
    session.serverId,
    sftpSession.currentPath,
    isFileManagerSessionActive,
  ])

  useEffect(() => {
    if (lastSftpRefreshRequestVersionRef.current === sftpRefreshRequestVersion) {
      return
    }

    lastSftpRefreshRequestVersionRef.current = sftpRefreshRequestVersion
    if (isFileManagerSessionActive && session.serverId) {
      sftpSession.refresh()
    }
  }, [
    session.serverId,
    sftpRefreshRequestVersion,
    sftpSession,
    isFileManagerSessionActive,
  ])

  const sessionTransfers = sftpSession.transfers
  const transfers = React.useMemo(
    () => mergeTransferTaskActions([sessionTransfers, externalTransfers]),
    [externalTransfers, sessionTransfers]
  )

  // 监控数据源跟随已就绪的终端页签保持订阅；后台面板仅暂停图表绘制，历史仍持续积累。
  const connectedServerId =
    hasReadyServer && session.serverId
      ? session.serverId
      : ''
  const monitorEnabled = canRenderInlinePanels && canUseMonitorCapability && hasReadyServer
  const { t: tTerminal } = useTranslation("terminal")
  const { t: tSettings } = useTranslation("terminalSettings")
  const terminalSurfaceBackground = useMemo(() => {
    // Workspace theme adapters may update in place; the version invalidates this memo.
    void effectiveThemeVersion
    const effectiveTerminalTheme = resolveTerminalThemeName(
      workspaceTheme?.terminalTheme,
      settings.theme,
    )
    const effectiveTerminalAppTheme = resolveTerminalAppThemeMode(
      workspaceTheme?.mode,
      effectiveAppTheme,
    )

    return getTerminalTheme(effectiveTerminalTheme, effectiveTerminalAppTheme).background
  }, [
    effectiveAppTheme,
    effectiveThemeVersion,
    settings.theme,
    workspaceTheme?.mode,
    workspaceTheme?.terminalTheme,
  ])
  const completionSettings = useMemo(() => ({
    completionMode: settings.completionMode,
    completionUseHistory: settings.completionUseHistory,
    completionUseScripts: settings.completionUseScripts,
    completionUseRemotePaths: settings.completionUseRemotePaths,
  }), [settings.completionMode, settings.completionUseHistory, settings.completionUseScripts, settings.completionUseRemotePaths])
  const completionConfig = useMemo(() => buildTerminalCompletionConfig(completionSettings), [completionSettings])
  const completionProviderEnabled = useMemo(() => buildTerminalCompletionProviderFlags(completionSettings), [completionSettings])
  const completionFetchOptions = useMemo(() => buildTerminalCompletionFetchOptions(completionSettings), [completionSettings])
  const pathCompletionCwd = sftpSession.currentPath || sftpSessionInitialPath || initialSftpPath
  const hasWorkspaceBackground = isTerminalSession && (
    !!settings.backgroundImage || isGlassTheme
  )
  const [enableTerminalWebgl, setEnableTerminalWebgl] = useState(
    () => isActive
  )

  useEffect(() => {
    if (isActive) {
      setEnableTerminalWebgl(true)
      return
    }

    const hibernateTimer = window.setTimeout(() => {
      setEnableTerminalWebgl(false)
    }, BACKGROUND_WEBGL_HIBERNATE_DELAY_MS)

    return () => window.clearTimeout(hibernateTimer)
  }, [isActive])
  const connectionLoaderServerName = formatConnectionTarget(session) || session.serverName || session.serverId
  // 工具栏外壳始终占用固定高度；连接完成只挂载操作内容，不再改变终端可用高度。
  const shouldReserveToolbar =
    chrome !== "content" &&
    isTerminalSession
  const shouldRenderToolbarActions = isActive && !effectiveIsLoading
  const shouldRenderSurface = surface !== "transparent"

  const toolPanel = (key: "docker" | "scripts" | "system", render: (dock: ToolDock) => React.ReactNode) => {
    const dock = toolDock(key)
    return (
      <aside data-terminal-panel={dock.position} data-terminal-tool={key}
        aria-label={tTerminal(terminalPanels[key].label)} aria-hidden={!dock.active} inert={!dock.active}
        className="@container/dock absolute inset-0 z-40 flex min-h-0 min-w-0 flex-col overflow-hidden bg-background text-foreground md:relative md:inset-auto md:bg-transparent"
        style={dock.active ? panelPlacement(key) : { display: "none" }}
        onKeyDown={event => {
          if (event.key !== "Escape" || event.defaultPrevented || event.nativeEvent.isComposing ||
            !event.currentTarget.contains(event.target as Node)) return
          event.preventDefault()
          dock.close()
          focusTerminal()
        }}>
        {render(dock)}
      </aside>
    )
  }
  const monitorFallback = <div className="h-full w-full px-3 py-1.5"><MonitorSkeleton /></div>
  const canHandleInternalBack = isActive && (
    canUseFileManager ||
    canUseAi ||
    canUseMobileMonitor || !!overlay
  )
  const handleInternalBack = React.useCallback(async () => {
    if (!isActive) {
      return false
    }

    if (overlay && overlay !== "files" && overlay !== "ai") {
      setTabState(session.id, { [terminalPanels[overlay].open]: false })
      return true
    }

    if (canUseFileManager) {
      if (sftpInternalBackHandler) {
        const handled = await sftpInternalBackHandler.handle()
        if (handled) {
          return true
        }
      }

      setTabState(session.id, { isFileManagerOpen: false })
      return true
    }

    if (canUseAi) {
      setTabState(session.id, { isAiInputOpen: false })
      return true
    }

    if (canUseMobileMonitor) {
      setTabState(session.id, { isMobileMonitorOpen: false })
      return true
    }

    return false
  }, [
    canUseAi,
    canUseFileManager,
    canUseMobileMonitor,
    overlay,
    isActive,
    session.id,
    setTabState,
    sftpInternalBackHandler,
  ])

  useEffect(() => {
    onInternalBackHandlerChange?.(
      session.id,
      canHandleInternalBack ? { handle: handleInternalBack } : null
    )

    return () => {
      onInternalBackHandlerChange?.(session.id, null)
    }
  }, [
    canHandleInternalBack,
    handleInternalBack,
    onInternalBackHandlerChange,
    session.id,
  ])

  useEffect(() => {
    onInternalBackAvailabilityChange?.(session.id, canHandleInternalBack)

    return () => {
      onInternalBackAvailabilityChange?.(session.id, false)
    }
  }, [canHandleInternalBack, onInternalBackAvailabilityChange, session.id])

  return (
    <MonitorWebSocketProvider
      serverId={connectedServerId}
      enabled={monitorEnabled}
      interval={TERMINAL_MONITOR_INTERVAL_SECONDS}
      monitorApi={workspaceMonitorApi}
    >
      <div className={cn(
        "flex min-w-0 flex-col relative overflow-hidden",
        shouldRenderBody ? "flex-1 h-full" : "shrink-0"
      )}>
        {shouldRenderSurface && (
          <div
            aria-hidden="true"
            className={cn(
              "absolute inset-0 pointer-events-none transition-colors",
              !isTerminalSession && "bg-background",
            )}
            style={isTerminalSession ? { backgroundColor: terminalSurfaceBackground } : undefined}
          />
        )}

        {/* 只有本次挂载期间经历过加载才播退场，首次挂载即已就绪的页签不会出现；终端始终独立挂载。 */}
        {shouldRenderBody && isActive && connectionParticlesPhase && isTerminalSession && (
          <div className="pointer-events-none absolute inset-0 z-[60]">
            <ConnectionParticles
              key={connectionRun}
              phase={connectionParticlesPhase}
              background={terminalSurfaceBackground}
              serverName={connectionLoaderServerName}
              stage={CONNECTION_PARTICLES_STAGES[session.connectionPhase]}
              onFinished={handleConnectionParticlesFinished}
            />
          </div>
        )}

        <div className={cn(
          "relative z-10 flex min-h-0 min-w-0 flex-col overflow-hidden",
          shouldRenderBody ? "flex-1" : "shrink-0"
        )}>
          {shouldReserveToolbar && (
            <SessionWorkspaceToolbar kind="terminal">
              {hasConnected && effectiveIsLoading ? (
                <div data-terminal-toolbar role="status" className="flex h-8 min-w-0 shrink-0 items-center gap-2 px-3 text-xs text-muted-foreground">
                  <span className="size-1.5 shrink-0 rounded-full bg-caution motion-safe:animate-pulse" />
                  <span className="truncate">{tTerminal("connectionLoaderReconnecting")}</span>
                </div>
              ) : <TerminalToolbar tools={shouldRenderToolbarActions ? [
                canUseSftpCapability && {
                  id: "files", label: tTerminal("titleFileManagerWithShortcut"), icon: <FolderOpen />,
                  pressed: canUseFileManager,
                  run: () => setTabState(session.id, { isFileManagerOpen: !canUseFileManager }),
                },
                {
                  id: "search", icon: <Search />, disabled: !hasTerminalInputApi,
                  label: settings.findShortcut ? `${tSettings("findShortcut")} (${settings.findShortcut})` : tSettings("findShortcut"),
                  run: () => {
                    restore()
                    requestAnimationFrame(() => terminalInputApiRef.current?.toggleSearch())
                  },
                },
                canShowLatency && {
                  id: "latency", icon: <Globe />, label: tTerminal("latencyTitle"), metric: "RTT",
                  render: slot => <NetworkLatencyPopover slot={slot} sessionId={session.id} />,
                },
                canUseMonitorCapability && {
                  id: "monitor", icon: <Activity />, label: tTerminal("titleMonitor"),
                  pressed: isMonitorButtonActive, run: toggleMonitor,
                },
                canUseDockerCapability && {
                  id: "docker", icon: <DockerIcon />, label: `${tTerminal("ariaDocker")} · ${dockerCount}`, metric: "Docker",
                  detail: <ToolMetric label="Docker" value={dockerCount}
                    color={Number.parseInt(dockerCount, 10) > 0 ? "text-status-connected" : "text-muted-foreground"} />,
                  pressed: shown("docker"), run: () => setTabState(session.id, { isDockerOpen: !shown("docker") }),
                },
                canUseScripts && {
                  id: "scripts", icon: <FileCode2 />, label: tTerminal("scriptLibraryTitle"),
                  pressed: shown("scripts"), run: () => setTabState(session.id, { isScriptsOpen: !shown("scripts") }),
                },
                canUseSystem && {
                  id: "system", icon: <PanelsTopLeft />, label: tTerminal("systemTools"),
                  pressed: shown("system"), run: () => setTabState(session.id, { isSystemOpen: !shown("system") }),
                },
                canUseAiCapability && {
                  id: "ai", icon: <Bot />, label: tTerminal("titleAiAssistantWithShortcut"), pressed: canUseAi,
                  preload: () => { void loadAiAssistantPanel().catch(error => console.error("Failed to preload AI panel:", error)) },
                  run: () => setTabState(session.id, { isAiInputOpen: !canUseAi }),
                },
              ] : []} />}
            </SessionWorkspaceToolbar>
          )}

          {/* All docked panels share one grid; placement preserves component state. */}
          {shouldRenderBody && (
          <PanelActionsContext value={isDesktopLayout ? panelHost : null}>
          <div ref={layoutRef} data-terminal-layout onKeyDownCapture={switchPanel} className="relative grid min-h-0 min-w-0 flex-1 overflow-hidden" style={panelGridStyle}>
            {/* 监控面板 */}
            {isTerminalSession && isDesktopLayout && (
              <div
                data-terminal-panel={tabState.monitorPosition}
                className="flex h-full min-h-0 min-w-0 w-full flex-col overflow-hidden text-foreground"
                style={panelPlacement("monitor")}
                inert={!shouldReserveInlineMonitor}
                aria-hidden={!shouldReserveInlineMonitor}
              >
                <div className="min-h-0 min-w-0 flex-1 overflow-hidden">
                  {shouldMountInlineMonitor && (
                    <React.Suspense fallback={monitorFallback}>
                      <MonitorPanel horizontal={tabState.monitorPosition === "bottom" || tabState.monitorPosition === "top"} isLive={isActive && shouldReserveInlineMonitor} />
                    </React.Suspense>
                  )}
                </div>
              </div>
            )}

            {/* 终端区域 */}
            <div inert={!!maximized} className={cn("relative min-h-0 min-w-0 overflow-hidden", maximized && "invisible")} style={{ gridColumn: isDesktopLayout ? 2 : 1, gridRow: isDesktopLayout ? 2 : 1 }}>
              {isTerminalSession ? (
                <WebTerminal
                  key={`web-terminal-${session.id}`}
                  sessionId={session.id}
                  serverId={session.serverId}
                  serverName={session.serverName}
                  host={session.host}
                  username={session.username}
                  isActive={isActive}
                  keyboardActive={keyboardActive && !maximized}
                  targetLabel={connectionLoaderServerName}
                  shouldConnect={session.shouldConnect}
                  onConnectionPhaseChange={handleSessionConnectionPhaseChange}
                  onAuthCancelled={handleSessionAuthCancelled}
                  onCommand={handleSessionCommand}
                  onInputApiChange={handleTerminalInputApiChange}
                  theme={settings.theme}
                  fontSize={settings.fontSize}
                  fontFamily={settings.fontFamily}
                  lineHeight={settings.lineHeight}
                  autoReconnect={settings.autoReconnect}
                  multiLinePasteWarning={settings.multiLinePasteWarning}
                  findShortcut={settings.findShortcut}
                  zoomInShortcut={settings.zoomInShortcut}
                  zoomOutShortcut={settings.zoomOutShortcut}
                  zoomResetShortcut={settings.zoomResetShortcut}
                  cursorStyle={settings.cursorStyle}
                  cursorBlink={settings.cursorBlink}
                  scrollback={settings.scrollback}
                  rightClickPaste={settings.rightClickPaste}
                  copyOnSelect={settings.copyOnSelect}
                  copyShortcut={settings.copyShortcut}
                  pasteShortcut={settings.pasteShortcut}
                  clearShortcut={settings.clearShortcut}
                  completionConfig={completionConfig}
                  completionProviderEnabled={completionProviderEnabled}
                  completionFetchOptions={completionFetchOptions}
                  pathCompletionCwd={pathCompletionCwd}
                  enableWebgl={enableTerminalWebgl}
                  transparentBackground={hasWorkspaceBackground}
                  fontWeight={settings.fontWeight}
                  fontWeightBold={resolveTerminalBoldFontWeight(settings.fontWeight)}
                />
              ) : null}
            </div>

            {shouldReserveMobileMonitor && (
              <div
                className={cn(
                  'terminal-mobile-monitor-surface absolute inset-0 z-30 overflow-hidden border-t md:hidden',
                  'border-border/60 text-foreground shadow-2xl'
                )}
              >
                {!hasWorkspaceBackground && (
                  <div
                    aria-hidden="true"
                    className="absolute inset-0 pointer-events-none"
                    style={{ backgroundColor: terminalSurfaceBackground }}
                  />
                )}
                <React.Suspense fallback={monitorFallback}>
                  <MonitorPanel className="relative h-full min-h-0 w-full" isLive={isActive} />
                </React.Suspense>
              </div>
            )}
          {isFileManagerSessionActive && (
            <FileManagerPanel
              position={tabState.fileManagerPosition}
              layoutStyle={panelPlacement("files")}
              keyboardActive={keyboardActive}
              isOpen={canUseFileManager}
              onClose={() => setTabState(session.id, { isFileManagerOpen: false })}
              serverId={session.serverId ?? ''}
              serverName={session.serverName || ''}
              host={session.host || ''}
              username={session.username || ''}
              isConnected={isTerminalReady}
              sessionId={session.id}
              sessionLabel={session.serverName || 'Session'}
              currentPath={sftpSession.currentPath}
              files={sftpSession.files}
              isLoading={sftpSession.isLoading}
              directorySource={sftpSession.directorySource}
              showLoadingOverlay={sftpSession.showLoadingOverlay}
              pendingPath={sftpSession.pendingPath}
              failedPath={sftpSession.failedPath}
              error={sftpSession.error}
              onNavigate={sftpSession.navigate}
              onNavigateBack={sftpSession.goBack}
              canNavigateBack={sftpSession.canGoBack}
              onNavigateForward={sftpSession.goForward}
              canNavigateForward={sftpSession.canGoForward}
              onInternalBackHandlerChange={setSftpInternalBackHandler}
              onRefresh={sftpSession.refresh}
              onUpload={sftpSession.uploadFiles}
              onUploadFolder={sftpSession.uploadFolder}
              onDownload={sftpSession.downloadFile}
              onDelete={sftpSession.deleteFile}
              onRename={sftpSession.renameFile}
              onCreateFolder={sftpSession.createFolder}
              onCreateFile={sftpSession.createFile}
              onBatchDelete={sftpSession.batchDeleteFiles}
              onBatchDownload={sftpSession.batchDownloadFiles}
              onReadFile={sftpSession.readFile}
              onSaveFile={sftpSession.saveFile}
              onInsertTerminalText={handleInsertTerminalText}
              onExecuteTerminalCommand={handleExecuteTerminalCommand}
              onDisconnect={() => setTabState(session.id, { isFileManagerOpen: false })}
              transfers={transfers}
              inlineTasks={sftpSession.inlineTasks}
              backgroundColor={hasWorkspaceBackground ? undefined : terminalSurfaceBackground}
            />
          )}

          {shouldMountAi && aiAssistantAdapters && (
            <React.Suspense fallback={canUseAi ? (
              <aside
                data-terminal-panel={tabState.aiPosition}
                aria-label={tTerminal("ariaAiAssistant")}
                style={panelPlacement("ai")}
                className="absolute inset-0 z-40 flex min-h-0 min-w-0 w-full flex-col bg-background text-foreground md:relative md:inset-auto"
              >
                <div className="flex items-center justify-between px-3 py-2 md:hidden">
                  <span className="text-sm">{tTerminal("ariaAiAssistant")}</span>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={tTerminal("common:cancel")}
                    onClick={() => setTabState(session.id, { isAiInputOpen: false })}
                  >
                    <X className="size-4" />
                  </Button>
                </div>
                <PageLoading className="min-h-0" delay={0} />
              </aside>
            ) : null}>
              <AiAssistantPanel
                keyboardActive={keyboardActive}
                position={tabState.aiPosition}
                layoutStyle={panelPlacement("ai")}
                isOpen={canUseAi}
                onClose={() => setTabState(session.id, { isAiInputOpen: false })}
                terminalSession={session}
                adapters={aiAssistantAdapters}
                backgroundColor={hasWorkspaceBackground ? undefined : terminalSurfaceBackground}
              />
            </React.Suspense>
          )}
          {toolsAvailable && canUseDockerCapability && toolPanel("docker", dock => (
            <DockerPanel dock={dock} serverId={session.serverId ?? ""} sessionId={session.id}
              isConnected={hasReadyServer} target={connectionLoaderServerName} onCountChange={setDockerCount} />
          ))}
          {toolsAvailable && canUseScripts && tabState.isScriptsOpen && toolPanel("scripts", dock => (
            <ScriptLibraryPanel dock={dock} sessionLabel={isTerminalReady ? connectionLoaderServerName ?? "" : tTerminal("scriptLibraryDisconnected")}
              canExecute={dock.active && keyboardActive && isTerminalReady && hasTerminalInputApi}
              onApplyScript={handleApplyScript} onFocusTerminal={focusTerminal} />
          ))}
          {toolsAvailable && canUseSystem && tabState.isSystemOpen && toolPanel("system", dock => (
            <SystemToolsPanel dock={dock} serverId={session.serverId ?? ""} connected={hasReadyServer}
              sessionLabel={connectionLoaderServerName ?? ""}
              canExecute={dock.active && keyboardActive && hasReadyServer && hasTerminalInputApi}
              onExecute={command => handleApplyScript(command, true)} onFocusTerminal={focusTerminal} />
          ))}
          {panelTabs}
          {panelResizeHandles}
          </div>
          </PanelActionsContext>
          )}
        </div>
      </div>
    </MonitorWebSocketProvider>
  )
}

export const TabTerminalContent = React.memo(TabTerminalContentComponent)
TabTerminalContent.displayName = 'TabTerminalContent'
