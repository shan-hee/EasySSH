import { useCrossSessionFileDropTarget } from "@/hooks/use-cross-session-file-drop-target"

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { TerminalSession } from "@/components/terminal/types"
import { ChevronDown, Plus, Settings, X } from "lucide-react"
import { SessionTabLabel } from "./session-tab-label"
import {
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
} from "@/components/ui/breadcrumb"
import { Badge } from "@/components/ui/badge"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuLabel,
  ContextMenuSeparator,
  ContextMenuTrigger,
} from "@/components/ui/context-menu"
import { Link } from "react-router-dom"
import {
  DndContext,
  DragEndEvent,
  DragOverlay,
  DragMoveEvent,
  DragStartEvent,
  PointerSensor,
  useSensor,
  useSensors,
  closestCenter,
} from "@dnd-kit/core"
import {
  SortableContext,
  useSortable,
  horizontalListSortingStrategy,
  arrayMove,
} from "@dnd-kit/sortable"
import { CSS, getEventCoordinates } from "@dnd-kit/utilities"
import { restrictToHorizontalAxis } from "@dnd-kit/modifiers"
import { useSystemConfig } from "@/contexts/system-config-context"
import { useTranslation } from "react-i18next"
import {
  getSplitPaneDragSessionId,
  hasSplitPaneDragSession,
} from "@/lib/session/split-pane-drag"
import {
  type CrossSessionFileDragData,
} from "@/lib/session/cross-session-file-drag"

interface SessionTabBarProps {
  sessions: TerminalSession[]
  activeId: string
  onChangeActive: (id: string) => void
  onNewSession: () => void
  onNewVncSession?: () => void
  onNewRdpSession?: () => void
  onNewSftpSession?: () => void
  onCloseSession: (id: string) => void
  onOpenSftpSession?: (sessionId: string) => void
  onDuplicateSession: (id: string) => void
  onCloseOthers: (id: string) => void
  onCloseAll: () => void
  onTogglePin: (id: string) => void
  onReorder: (newOrderIds: string[]) => void
  onOpenSettings?: () => void
  hideBreadcrumb?: boolean
  onDetachSession?: (id: string) => void
  canDetachSession?: (session: TerminalSession) => boolean
  canCloseSession?: (session: TerminalSession) => boolean
  detachedSessionIds?: string[]
  showContextMenu?: boolean
  onTabDragStart?: (event: SessionTabDragEvent) => void
  onTabDragMove?: (event: SessionTabDragEvent) => void
  onTabDragEnd?: (event: SessionTabDragEvent) => boolean | void
  onTabDragCancel?: () => void
  onRestoreDetachedSession?: (id: string) => void
  onSplitPaneDropToTab?: (sessionId: string, targetSessionId: string, side: SessionTabDropSide) => boolean | void
  canAcceptCrossSessionFileDrop?: (targetSession: TerminalSession) => boolean
  onCrossSessionFileDrop?: (targetSessionId: string, dragData: CrossSessionFileDragData) => void
  canShowContextMenu?: (session: TerminalSession) => boolean
  endContent?: ReactNode
}

export type SessionTabDropSide = "top" | "right" | "bottom" | "left"
export type { CrossSessionFileDragData }

export type SessionTabDragEvent = {
  session: TerminalSession
  sessionId: string
  clientX: number
  clientY: number
  deltaX: number
  deltaY: number
  isOverTabBar: boolean
}

const CONNECTION_PROTOCOLS = ["SFTP", "noVNC", "RDP"] as const
type ConnectionProtocol = typeof CONNECTION_PROTOCOLS[number]

const TAB_DETACH_THRESHOLD_Y = 44
const TAB_WORKSPACE_DROP_THRESHOLD_Y = 18

const getTabDragEvent = (
  event: DragStartEvent | DragMoveEvent | DragEndEvent,
  session: TerminalSession,
  tabBarElement?: HTMLElement | null
): SessionTabDragEvent => {
  const initialRect = event.active.rect.current.initial
  const translatedRect = event.active.rect.current.translated
  const rect = translatedRect ?? initialRect
  const delta = "delta" in event ? event.delta : { x: 0, y: 0 }
  const activatorCoordinates = getEventCoordinates(event.activatorEvent)
  const clientX = activatorCoordinates
    ? activatorCoordinates.x + delta.x
    : rect
      ? rect.left + rect.width / 2
      : 0
  const clientY = activatorCoordinates
    ? activatorCoordinates.y + delta.y
    : rect
      ? rect.top + rect.height / 2
      : 0
  const tabBarRect = tabBarElement?.getBoundingClientRect()

  return {
    session,
    sessionId: session.id,
    clientX,
    clientY,
    deltaX: delta.x,
    deltaY: delta.y,
    isOverTabBar: !!(
      tabBarRect &&
      clientX >= tabBarRect.left &&
      clientX <= tabBarRect.right &&
      clientY >= tabBarRect.top &&
      clientY <= tabBarRect.bottom
    ),
  }
}

// 可排序的页签子组件
interface SortableTabProps {
  session: TerminalSession
  isActive: boolean
  isDetached?: boolean
  canClose: boolean
  onChangeActive: (id: string) => void
  onCloseSession: (id: string) => void
  onAuxClick: (e: React.MouseEvent, id: string, pinned?: boolean) => void
  onDoubleClick: (id: string) => void
  canAcceptCrossSessionFileDrop?: (targetSession: TerminalSession) => boolean
  onCrossSessionFileDrop?: (targetSessionId: string, dragData: CrossSessionFileDragData) => void
}

function SortableTab(props: SortableTabProps) {
  const drag = useSortable({
    id: props.session.id,
    transition: { duration: 120, easing: "ease-out" },
  })
  return <SessionTab {...props} drag={drag} />
}

function SessionTab({
  drag,
  session,
  isActive,
  isDetached,
  canClose,
  onChangeActive,
  onCloseSession,
  onAuxClick,
  onDoubleClick,
  canAcceptCrossSessionFileDrop,
  onCrossSessionFileDrop,
}: SortableTabProps & { drag?: ReturnType<typeof useSortable> }) {
  const { t } = useTranslation("terminal")
  const { isCrossSessionFileDragOver, fileDropRef } = useCrossSessionFileDropTarget({
    sessionId: session.id,
    enabled: canAcceptCrossSessionFileDrop?.(session) ?? true,
    onDrop: onCrossSessionFileDrop,
  })
  const setNodeRef = drag?.setNodeRef
  const combinedTabRef = useCallback((element: HTMLDivElement | null) => {
    setNodeRef?.(element)
    fileDropRef(element)
  }, [setNodeRef, fileDropRef])

  return (
    <div
      ref={combinedTabRef}
      style={drag ? {
        transform: CSS.Transform.toString(drag.transform),
        transition: drag.isDragging ? "none" : drag.transition,
        opacity: drag.isDragging ? 0 : 1,
      } : undefined}
      data-session-tab-id={session.id}
      onAuxClick={(event) => onAuxClick(event, session.id, session.pinned)}
      className={cn(
        "flex h-8 shrink-0 select-none items-center rounded-md text-xs font-medium motion-safe:transition-colors motion-safe:duration-150",
        isActive ? "bg-surface-selected text-foreground" : "text-muted-foreground dark:text-detail-foreground hover:bg-surface-hover hover:text-foreground",
        isDetached && "italic",
        isCrossSessionFileDragOver && "bg-primary/10 text-primary ring-2 ring-inset ring-primary",
      )}
    >
      <button
        {...drag?.attributes}
        {...drag?.listeners}
        ref={drag?.setActivatorNodeRef}
        type="button"
        aria-pressed={isActive}
        className={cn("flex h-full min-w-0 touch-none items-center rounded-md pl-2.5 active:cursor-grabbing focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring", canClose ? "pr-1" : "pr-2.5", drag && "cursor-grab")}
        onClick={() => onChangeActive(session.id)}
        onDoubleClick={() => onDoubleClick(session.id)}
      >
        <SessionTabLabel session={session} />
      </button>
      {canClose && (
        <button
          type="button"
          className="mr-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground motion-safe:transition-colors hover:bg-negative/10 hover:text-negative focus-visible:text-negative focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring pointer-coarse:size-7"
          onPointerDown={(event) => event.stopPropagation()}
          onClick={(event) => { event.stopPropagation(); onCloseSession(session.id) }}
          aria-label={`${t("ariaCloseTab")} · ${session.serverName}`}
          title={t("ariaCloseTab")}
        ><X className="size-3.5" /></button>
      )}
    </div>
  )
}

export function SessionTabBar(props: SessionTabBarProps) {
  const {
    sessions,
    activeId,
    onChangeActive,
    onNewSession,
    onNewVncSession,
    onNewRdpSession,
    onNewSftpSession,
    onCloseSession,
    onDuplicateSession,
    onOpenSftpSession,
    onCloseOthers,
    onCloseAll,
    onTogglePin,
    onReorder,
    onOpenSettings,
    hideBreadcrumb = false,
    onDetachSession,
    canDetachSession,
    canCloseSession,
    detachedSessionIds = [],
    showContextMenu = true,
    onTabDragStart,
    onTabDragMove,
    onTabDragEnd,
    onTabDragCancel,
    onRestoreDetachedSession,
    onSplitPaneDropToTab,
    canAcceptCrossSessionFileDrop,
    onCrossSessionFileDrop,
    canShowContextMenu,
    endContent,
  } = props

  const { config } = useSystemConfig()
  const { t: tTerminal } = useTranslation("terminal")

  // 客户端挂载状态（解决 DndContext 水合不匹配问题）
  const [isMounted, setIsMounted] = useState(false)
  const [connectionProtocol, setConnectionProtocol] = useState<ConnectionProtocol>("SFTP")

  useEffect(() => {
    setIsMounted(true)
  }, [])

  const tabBarRef = useRef<HTMLDivElement>(null)
  const stripRef = useRef<HTMLDivElement>(null)

  // Keep the active tab visible without scrolling the terminal or moving keyboard focus.
  useEffect(() => {
    const strip = stripRef.current
    if (!strip || !activeId) return
    const tab = Array.from(strip.querySelectorAll<HTMLElement>("[data-session-tab-id]"))
      .find(element => element.dataset.sessionTabId === activeId)
    if (!tab) return
    const viewport = strip.getBoundingClientRect()
    const bounds = tab.getBoundingClientRect()
    if (bounds.left < viewport.left) strip.scrollLeft += bounds.left - viewport.left
    else if (bounds.right > viewport.right) strip.scrollLeft += bounds.right - viewport.right
  }, [activeId, isMounted, sessions.length])

  // 使用 @dnd-kit 配置拖拽传感器
  const sensors = useSensors(
    useSensor(PointerSensor, {
      activationConstraint: {
        distance: 4, // 保留点击容差，同时缩短拖起前的空行程
      },
    })
  )

  // 拖拽活动状态
  const [draggedSession, setDraggedSession] = useState<TerminalSession | null>(null)
  const forwardedWorkspaceDragMoveRef = useRef(false)
  const detachedIdSet = useMemo(() => new Set(detachedSessionIds), [detachedSessionIds])
  const sessionIds = useMemo(() => sessions.map((s) => s.id), [sessions])
  const sessionById = useMemo(
    () => new Map(sessions.map((session) => [session.id, session])),
    [sessions]
  )

  // 拖拽结束处理
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event
    setDraggedSession(null)
    forwardedWorkspaceDragMoveRef.current = false

    const activeSession = sessionById.get(String(active.id))
    if (activeSession) {
      const handled = onTabDragEnd?.(getTabDragEvent(event, activeSession, tabBarRef.current))
      if (handled) {
        return
      }
    }

    if (
      !onTabDragEnd &&
      onDetachSession &&
      activeSession &&
      event.delta.y > TAB_DETACH_THRESHOLD_Y &&
      (canDetachSession?.(activeSession) ?? true)
    ) {
      onDetachSession(String(active.id))
      return
    }

    if (!over || active.id === over.id) return

    const oldIndex = sessions.findIndex((s) => s.id === String(active.id))
    const newIndex = sessions.findIndex((s) => s.id === String(over.id))

    if (oldIndex !== -1 && newIndex !== -1) {
      const newOrder = arrayMove(sessions, oldIndex, newIndex).map((s) => s.id)
      onReorder(newOrder)
    }
  }

  // 拖拽开始处理
  const handleDragStart = (event: DragStartEvent) => {
    const session = sessionById.get(String(event.active.id))
    if (session) {
      setDraggedSession(session)
      forwardedWorkspaceDragMoveRef.current = false
      onTabDragStart?.(getTabDragEvent(event, session, tabBarRef.current))
    }
  }

  const handleDragMove = (event: DragMoveEvent) => {
    const session = sessionById.get(String(event.active.id))
    if (session) {
      const tabDragEvent = getTabDragEvent(event, session, tabBarRef.current)
      const shouldForwardMove = (
        !tabDragEvent.isOverTabBar ||
        Math.abs(tabDragEvent.deltaY) >= TAB_WORKSPACE_DROP_THRESHOLD_Y ||
        forwardedWorkspaceDragMoveRef.current
      )
      if (shouldForwardMove) {
        onTabDragMove?.(tabDragEvent)
        forwardedWorkspaceDragMoveRef.current = (
          !tabDragEvent.isOverTabBar ||
          Math.abs(tabDragEvent.deltaY) >= TAB_WORKSPACE_DROP_THRESHOLD_Y
        )
      }
    }
  }

  const handleDragCancel = () => {
    setDraggedSession(null)
    forwardedWorkspaceDragMoveRef.current = false
    onTabDragCancel?.()
  }

  const onAuxClick = (e: React.MouseEvent, id: string, pinned?: boolean) => {
    // 中键关闭
    const session = sessions.find((s) => s.id === id)
    const canClose = session ? (canCloseSession?.(session) ?? !pinned) : !pinned
    if (e.button === 1 && canClose) {
      e.preventDefault()
      onCloseSession(id)
    }
  }

  const onDoubleClick = (id: string) => onTogglePin(id)

  const activeSession = sessions.find(s => s.id === activeId)
  const tabDragOverlay = (
    <DragOverlay
      dropAnimation={null}
      transition="none"
      style={{ pointerEvents: "none", willChange: "transform" }}
      zIndex={10000}
    >
      {draggedSession ? (
        <div aria-hidden className="flex h-8 items-center rounded-md border bg-popover px-2.5 text-xs font-medium text-popover-foreground shadow-sm">
          <SessionTabLabel session={draggedSession} />
        </div>
      ) : null}
    </DragOverlay>
  )

  const handleSplitPaneDragOver = (event: React.DragEvent<HTMLDivElement>) => {
    if ((!onRestoreDetachedSession && !onSplitPaneDropToTab) || !hasSplitPaneDragSession(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    event.dataTransfer.dropEffect = "move"
  }

  const handleSplitPaneDrop = (event: React.DragEvent<HTMLDivElement>) => {
    if ((!onRestoreDetachedSession && !onSplitPaneDropToTab) || !hasSplitPaneDragSession(event.dataTransfer)) {
      return
    }

    event.preventDefault()
    event.stopPropagation()
    const sessionId = getSplitPaneDragSessionId(event.dataTransfer)
    if (sessionId) {
      const targetElement = (event.target as HTMLElement | null)?.closest<HTMLElement>("[data-session-tab-id]")
      const targetSessionId = targetElement?.dataset.sessionTabId
      if (targetSessionId && targetSessionId !== sessionId) {
        const targetSession = sessions.find((session) => session.id === targetSessionId)
        if (targetSession && targetSession.type !== "config") {
          const rect = targetElement.getBoundingClientRect()
          const side: SessionTabDropSide = event.clientX < rect.left + rect.width / 2 ? "left" : "right"
          const handled = onSplitPaneDropToTab?.(sessionId, targetSessionId, side)
          if (handled) return
        }
      }
      onRestoreDetachedSession?.(sessionId)
    }
  }

  const renderTabContextMenu = (session: TerminalSession, tab: React.ReactElement) => {
    if (!showContextMenu || (canShowContextMenu && !canShowContextMenu(session))) {
      return tab
    }

    return (
      <ContextMenu key={session.id}>
        <ContextMenuTrigger asChild>
          <div className="shrink-0">{tab}</div>
        </ContextMenuTrigger>
        <ContextMenuContent className="min-w-48">
          <ContextMenuLabel className="text-xs font-medium text-muted-foreground">
            {tTerminal("tabMenuTitle")}
          </ContextMenuLabel>
          <ContextMenuSeparator />
          {session.type === "terminal" && session.serverId && onOpenSftpSession && <ContextMenuItem onSelect={() => onOpenSftpSession(session.id)}>{tTerminal("sftpOpenCurrent")}</ContextMenuItem>}
          <ContextMenuItem disabled={!(canCloseSession?.(session) ?? !session.pinned)} onSelect={() => onCloseSession(session.id)}>{tTerminal("ariaCloseTab")}</ContextMenuItem>
          <ContextMenuItem onSelect={() => onDuplicateSession(session.id)}>
            {tTerminal("tabMenuDuplicate")}
          </ContextMenuItem>
          <ContextMenuItem onSelect={() => onCloseOthers(session.id)}>
            {tTerminal("tabMenuCloseOthers")}
          </ContextMenuItem>
          <ContextMenuItem variant="destructive" onSelect={onCloseAll}>
            {tTerminal("tabMenuCloseAll")}
          </ContextMenuItem>
          <ContextMenuSeparator />
          <ContextMenuItem onSelect={() => onTogglePin(session.id)}>
            {tTerminal(session.pinned ? "unpinTab" : "pinTab")}
          </ContextMenuItem>
        </ContextMenuContent>
      </ContextMenu>
    )
  }

  const availableProtocols = CONNECTION_PROTOCOLS.filter(protocol =>
    protocol === "SFTP" ? !!onNewSftpSession : protocol === "noVNC" ? !!onNewVncSession : !!onNewRdpSession,
  )
  const activeProtocol = availableProtocols.includes(connectionProtocol)
    ? connectionProtocol
    : availableProtocols[0] ?? "SFTP"

  const connectionActions = (
    <div role="group" aria-label={tTerminal("connectionActions")} className="ml-1 flex shrink-0 items-center rounded-lg transition-colors hover:bg-accent/70 focus-within:bg-accent/70 dark:hover:bg-surface-hover dark:focus-within:bg-surface-hover">
      <Button
        variant="ghost"
        size="icon"
        className="h-8 w-8 rounded-lg text-muted-foreground dark:text-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
        onClick={onNewSession}
        aria-label={tTerminal("newSshSession")}
        title={tTerminal("newSshSession")}
      >
        <Plus className="h-4 w-4" />
      </Button>
      {availableProtocols.length > 0 && (
        <>
          <Button
            variant="ghost"
            size="sm"
            className="h-8 w-16 rounded-lg px-2 text-muted-foreground dark:text-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
            onClick={activeProtocol === "SFTP" ? onNewSftpSession : activeProtocol === "noVNC" ? onNewVncSession : onNewRdpSession}
            aria-label={tTerminal(activeProtocol === "SFTP" ? "sftpPickerActionLabel" : activeProtocol === "noVNC" ? "vncTitle" : "rdpTitle")}
            title={tTerminal(activeProtocol === "SFTP" ? "sftpPickerActionLabel" : activeProtocol === "noVNC" ? "vncTitle" : "rdpTitle")}
          >
            {activeProtocol}
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="h-8 w-7 rounded-lg text-muted-foreground dark:text-foreground hover:bg-transparent hover:text-foreground dark:hover:bg-transparent"
                aria-label={tTerminal("selectConnectionProtocol")}
                title={tTerminal("selectConnectionProtocol")}
              >
                <ChevronDown className="h-3.5 w-3.5" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuRadioGroup value={activeProtocol} onValueChange={(value) => {
                const next = availableProtocols.find(protocol => protocol === value)
                if (next) setConnectionProtocol(next)
              }}>
                {availableProtocols.map((protocol) => (
                  <DropdownMenuRadioItem key={protocol} value={protocol}>
                    {protocol}
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </>
      )}
    </div>
  )

  return (
    <>
      {/* 面包屑导航（可隐藏） */}
      {!hideBreadcrumb && (
        <header className="flex h-12 shrink-0 items-center gap-2 transition-none">
          <div className="flex min-w-0 flex-1 items-center gap-2 overflow-hidden px-4 [&_[data-slot=breadcrumb-page]]:max-w-48 [&_[data-slot=breadcrumb-page]]:truncate">
            <Breadcrumb>
              <BreadcrumbList>
                <BreadcrumbItem className="hidden md:block">
                  <BreadcrumbLink asChild>
                    <Link to="/dashboard">
                      {config?.system_name || "EasySSH"}
                    </Link>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                {activeSession && (
                  <>
                    <BreadcrumbSeparator className="hidden md:block" />
                    {activeSession.type === "config" ? (
                      <BreadcrumbItem>
                        <BreadcrumbPage>{activeSession.serverName}</BreadcrumbPage>
                      </BreadcrumbItem>
                    ) : (
                      <>
                        {activeSession.group && (
                          <>
                            <BreadcrumbItem className="hidden md:block">
                              <BreadcrumbPage>{activeSession.group}</BreadcrumbPage>
                            </BreadcrumbItem>
                            <BreadcrumbSeparator className="hidden md:block" />
                          </>
                        )}
                        <BreadcrumbItem>
                          <BreadcrumbPage>{activeSession.serverName}</BreadcrumbPage>
                        </BreadcrumbItem>
                      </>
                    )}
                  </>
                )}
              </BreadcrumbList>
            </Breadcrumb>
            {/* 标签显示 */}
            {activeSession?.tags && activeSession.tags.length > 0 && (
              <div className="ml-4 hidden min-w-0 items-center gap-1 lg:flex">
                {activeSession.tags.slice(0, 3).map((tag, i) => (
                  <Badge key={i} variant="secondary" className="max-w-36 truncate text-xs">
                    {tag}
                  </Badge>
                ))}
              </div>
            )}
          </div>
        </header>
      )}

      {/* 页签栏（现代化设计） */}
      <div ref={tabBarRef} data-terminal-tab-bar className={
        "w-full min-w-0 text-foreground transition-colors [--wails-draggable:drag]"
      } onDragOver={handleSplitPaneDragOver} onDrop={handleSplitPaneDrop}>
        <div className={cn(
          "flex h-10 min-w-0 items-center gap-0 overflow-hidden [--wails-draggable:drag]",
          endContent ? "pl-2" : "px-2"
        )}>
          {/* Tabs 容器 */}
          <div ref={stripRef} className="h-10 min-w-0 overflow-x-auto overflow-y-hidden pb-1 scrollbar-custom [--wails-draggable:drag]">
            {isMounted ? (
              // 客户端渲染：带拖动功能
              <DndContext
                sensors={sensors}
                collisionDetection={closestCenter}
                onDragStart={handleDragStart}
                onDragMove={handleDragMove}
                onDragEnd={handleDragEnd}
                onDragCancel={handleDragCancel}
                modifiers={onDetachSession ? [] : [restrictToHorizontalAxis]}
              >
                <SortableContext
                  items={sessionIds}
                  strategy={horizontalListSortingStrategy}
                >
                  <div className="flex min-h-0 w-max items-center gap-1 pt-1 [--wails-draggable:no-drag]">
                    {sessions.map((s) => renderTabContextMenu(
                      s,
                      <SortableTab
                        key={s.id}
                        session={s}
                        isActive={s.id === activeId}
                        isDetached={detachedIdSet.has(s.id)}
                        canClose={canCloseSession?.(s) ?? !s.pinned}
                        onChangeActive={onChangeActive}
                        onCloseSession={onCloseSession}
                        onAuxClick={onAuxClick}
                        onDoubleClick={onDoubleClick}
                        canAcceptCrossSessionFileDrop={canAcceptCrossSessionFileDrop}
                        onCrossSessionFileDrop={onCrossSessionFileDrop}
                      />
                    ))}

                  </div>
                </SortableContext>

                {/* 拖动预览层 */}
                {typeof document === "undefined"
                  ? tabDragOverlay
                  : createPortal(tabDragOverlay, document.body)}
              </DndContext>
            ) : (
              // 服务端渲染：静态页签（无拖动功能）
              <div className="flex min-h-0 w-max items-center gap-1 pt-1 [--wails-draggable:no-drag]">
                {sessions.map((s) => renderTabContextMenu(
                  s,
                  <SessionTab
                    key={s.id}
                    session={s}
                    isActive={s.id === activeId}
                    isDetached={detachedIdSet.has(s.id)}
                    canClose={canCloseSession?.(s) ?? !s.pinned}
                    onChangeActive={onChangeActive}
                    onCloseSession={onCloseSession}
                    onAuxClick={onAuxClick}
                    onDoubleClick={onDoubleClick}
                    canAcceptCrossSessionFileDrop={canAcceptCrossSessionFileDrop}
                    onCrossSessionFileDrop={onCrossSessionFileDrop}
                  />
                ))}

              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center [--wails-draggable:no-drag]">{connectionActions}</div>
          <div className="h-full min-w-0 flex-1" />
          <div className="flex shrink-0 items-center gap-1 px-1 [--wails-draggable:no-drag]">
            {onOpenSettings && (
              <Button
                variant="ghost"
                size="icon"
                className={cn(
                  "h-8 w-8 rounded-lg text-muted-foreground hover:bg-accent/70 hover:text-accent-foreground dark:text-foreground dark:hover:bg-surface-hover dark:hover:text-foreground",
                )}
                onClick={onOpenSettings}
                aria-label={tTerminal("ariaSettings")}
                title={tTerminal("titleSettings")}
              >
                <Settings className="h-4 w-4" />
              </Button>
            )}
          </div>

          {endContent ? (
            <div className="flex h-full shrink-0 items-stretch [--wails-draggable:no-drag]">
              {endContent}
            </div>
          ) : null}
        </div>
      </div>

    </>
  )
}
