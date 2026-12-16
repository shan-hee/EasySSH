import { useContext, type ReactNode } from "react"
import { SessionWorkspaceToolbarContext } from "@/components/tabs/session-workspace-toolbar"

import {
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent as ReactPointerEvent,
} from "react"
import { ChevronLeft, ChevronRight, Clipboard, CornerDownRight, FolderInput, Home, LoaderCircle, Maximize2, Minimize2, MoreHorizontal, Pencil, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { cn } from "@/lib/utils"
import { TransferTaskPanel } from "@/components/sftp/transfer-task-panel"
import { ActivityLogPane } from "@/components/ssh-workspace/activity-log-pane"
import { useOptionalSshWorkspace } from "@/components/ssh-workspace/ssh-workspace"
import { useWorkspaceSftpTranslator } from "@/components/ssh-workspace/use-workspace-translator"
import type { TransferTaskActions } from "@/lib/session/transfer-controller"
import type { SftpTerminalPathActions } from "@/components/sftp/sftp-manager"

const PATH_DRAG_THRESHOLD_PX = 5

interface PathDragState {
  pointerId: number
  startX: number
  startY: number
  startScrollLeft: number
  dragging: boolean
}

export interface SftpWorkspaceToolbarProps {
  leadingAction?: ReactNode
  displayPath: string
  pendingPath?: string | null
  failedPath?: string | null
  pathInputValue: string
  pathSegments: string[]
  isEditingPath: boolean
  isEditorOpen: boolean
  onPathInputValueChange: (value: string) => void
  onEditingPathChange: (value: boolean) => void
  onNavigate: (path: string) => void
  onNavigateBack?: () => void | Promise<void>
  canNavigateBack?: boolean
  onNavigateForward?: () => void | Promise<void>
  canNavigateForward?: boolean

  terminalPathActions?: SftpTerminalPathActions
  toolbarActions?: ReactNode
  /** 当前服务器相关的传输任务；未提供时不显示传输面板。 */
  transfers?: TransferTaskActions
  isFullscreen: boolean
  onToggleFullscreen?: () => void
  onDisconnect: () => void
}

export function SftpWorkspaceToolbar({
  leadingAction,
  displayPath,
  pendingPath,
  failedPath,
  pathInputValue,
  pathSegments,
  isEditingPath,
  isEditorOpen,
  onPathInputValueChange,
  onEditingPathChange,
  onNavigate,
  onNavigateBack,
  canNavigateBack,
  onNavigateForward,
  canNavigateForward,
  terminalPathActions,
  toolbarActions,
  transfers,
  isFullscreen,
  onToggleFullscreen,
  onDisconnect,
}: SftpWorkspaceToolbarProps) {
  const tSftp = useWorkspaceSftpTranslator()
  const workspaceToolbar = useContext(SessionWorkspaceToolbarContext)
  const workspace = useOptionalSshWorkspace()
  const showActivityLogPane = workspace?.layout !== "desktop"
  const pathScrollRef = useRef<HTMLDivElement | null>(null)
  const pathDragStateRef = useRef<PathDragState | null>(null)
  const suppressNextPathClickRef = useRef(false)
  const [isPathOverflowing, setIsPathOverflowing] = useState(false)
  const [isDraggingPath, setIsDraggingPath] = useState(false)

  useLayoutEffect(() => {
    const pathElement = pathScrollRef.current
    if (!pathElement || isEditingPath) {
      setIsPathOverflowing(false)
      return
    }

    const updateOverflowState = () => {
      setIsPathOverflowing(pathElement.scrollWidth > pathElement.clientWidth + 1)
    }

    updateOverflowState()
    pathElement.scrollLeft = pathElement.scrollWidth
    const resizeObserver = new ResizeObserver(updateOverflowState)
    resizeObserver.observe(pathElement)

    return () => resizeObserver.disconnect()
  }, [displayPath, isEditingPath])

  const handlePathPointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.pointerType !== "mouse" || event.button !== 0 || !isPathOverflowing) {
      return
    }

    pathDragStateRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startScrollLeft: event.currentTarget.scrollLeft,
      dragging: false,
    }
  }

  const handlePathPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragState = pathDragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    const deltaX = event.clientX - dragState.startX
    const deltaY = event.clientY - dragState.startY

    if (!dragState.dragging) {
      if (
        Math.abs(deltaX) < PATH_DRAG_THRESHOLD_PX ||
        Math.abs(deltaX) <= Math.abs(deltaY)
      ) {
        return
      }

      dragState.dragging = true
      event.currentTarget.setPointerCapture(event.pointerId)
      setIsDraggingPath(true)
    }

    event.preventDefault()
    event.currentTarget.scrollLeft = dragState.startScrollLeft - deltaX
  }

  const finishPathPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragState = pathDragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId)
    }

    suppressNextPathClickRef.current = dragState.dragging
    if (dragState.dragging) {
      window.setTimeout(() => {
        suppressNextPathClickRef.current = false
      }, 0)
    }
    pathDragStateRef.current = null
    setIsDraggingPath(false)
  }

  const cancelPathPointerDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragState = pathDragStateRef.current
    if (!dragState || dragState.pointerId !== event.pointerId) {
      return
    }

    pathDragStateRef.current = null
    suppressNextPathClickRef.current = false
    setIsDraggingPath(false)
  }

  const handlePathPointerLeave = (event: ReactPointerEvent<HTMLDivElement>) => {
    const dragState = pathDragStateRef.current
    if (
      dragState &&
      dragState.pointerId === event.pointerId &&
      !dragState.dragging
    ) {
      pathDragStateRef.current = null
    }
  }

  const navigateHome = () => onNavigate("/")

  const navigateBack = () => {
    if (!canNavigateBack || !onNavigateBack) {
      return
    }

    void onNavigateBack()
  }

  const navigateForward = () => {
    if (!canNavigateForward || !onNavigateForward) {
      return
    }

    void onNavigateForward()
  }

  const finishPathEdit = (nextPath: string) => {
    onEditingPathChange(false)
    const normalized = nextPath.trim()
    if (normalized && (normalized !== displayPath || failedPath)) {
      onNavigate(normalized)
    } else {
      onPathInputValueChange(displayPath)
    }
  }

  const editPath = () => {
    onPathInputValueChange(failedPath ?? displayPath)
    onEditingPathChange(true)
  }
  const pathActions = terminalPathActions && [
    { label: tSftp("terminalCopyPath"), Icon: Clipboard, action: terminalPathActions.onCopy },
    { label: tSftp("terminalInsertPath"), Icon: CornerDownRight, action: terminalPathActions.onInsert },
    { label: tSftp("terminalChangeDirectory"), Icon: FolderInput, action: terminalPathActions.onEnter },
  ]

  return (
    <div data-sftp-toolbar="workspace" className="@container/path flex shrink-0 items-center justify-between gap-1 overflow-x-auto border-b px-2 py-1.5 text-sm scrollbar-custom">
      <div className="flex min-w-52 flex-1 items-center gap-1">
        {leadingAction}
        <div className="flex items-center gap-1 shrink-0">
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md transition-colors text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-40"
            onClick={navigateBack}
            disabled={!canNavigateBack || !onNavigateBack}
            title={tSftp("historyBackTooltip")}
            aria-label={tSftp("historyBackTooltip")}
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </Button>
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md transition-colors text-muted-foreground hover:bg-accent hover:text-accent-foreground disabled:pointer-events-none disabled:opacity-40"
            onClick={navigateForward}
            disabled={!canNavigateForward || !onNavigateForward}
            title={tSftp("historyForwardTooltip")}
            aria-label={tSftp("historyForwardTooltip")}
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </Button>
        </div>

        <div className="flex min-w-28 flex-1 items-center gap-1">
          <div className="relative flex-1 min-w-0">
            {pendingPath && (
              <span className="pointer-events-none absolute right-2 top-1/2 z-10 -translate-y-1/2" role="status" aria-label={tSftp("openingPath", { path: pendingPath })}>
                <LoaderCircle className="h-3.5 w-3.5 animate-spin text-muted-foreground" />
              </span>
            )}
            {isEditingPath ? (
              <>
                <button
                  onClick={navigateHome}
                  className={cn(
                    "absolute left-2 top-1/2 -translate-y-1/2 z-10 p-0.5 rounded-md",
                    "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    "transition-colors",
                  )}
                  title={tSftp("pathRootTooltip")}
                  aria-label={tSftp("pathRootTooltip")}
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
                <Input
                  data-sftp-glass-control="path"
                  value={pathInputValue}
                  onChange={(event) => onPathInputValueChange(event.target.value)}
                  aria-label={tSftp("pathInputPlaceholder")}
                  aria-busy={!!pendingPath}
                  autoComplete="off" autoCapitalize="none" spellCheck={false}
                  onKeyDown={(event) => {
                    if (event.nativeEvent.isComposing || event.keyCode === 229) return
                    if (event.key === "Enter") {
                      event.preventDefault()
                      event.stopPropagation()
                      finishPathEdit(event.currentTarget.value)
                    } else if (event.key === "Escape") {
                      event.preventDefault()
                      event.stopPropagation()
                      onPathInputValueChange(displayPath)
                      onEditingPathChange(false)
                    }
                  }}
                  onBlur={() => {
                    onPathInputValueChange(displayPath)
                    onEditingPathChange(false)
                  }}
                  autoFocus
                  placeholder={tSftp("pathInputPlaceholder")}
                  className="h-7 border-0 bg-muted py-0.5 pl-7 pr-7 font-mono text-xs leading-4 placeholder:text-muted-foreground"
                />
              </>
            ) : (
              <div
                ref={pathScrollRef}
                data-sftp-glass-control="path"
                onPointerDown={handlePathPointerDown}
                onPointerMove={handlePathPointerMove}
                onPointerUp={finishPathPointerDrag}
                onPointerCancel={cancelPathPointerDrag}
                onPointerLeave={handlePathPointerLeave}
                onClickCapture={(event) => {
                  if (!suppressNextPathClickRef.current) {
                    return
                  }

                  suppressNextPathClickRef.current = false
                  event.preventDefault()
                  event.stopPropagation()
                }}
                onClick={editPath}
                className={cn(
                  "flex h-7 items-center gap-0.5 overflow-x-auto overflow-y-hidden rounded-md border-0 bg-muted py-0.5 pl-7 pr-7",
                  "scrollbar-none font-mono text-xs leading-4 select-none",
                  isPathOverflowing ? "cursor-grab" : "cursor-text",
                  isDraggingPath && "cursor-grabbing",
                  "hover:bg-accent transition-colors",
                )}
                title={`${displayPath} · ${tSftp("pathClickToEdit")}`}
              >
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    navigateHome()
                  }}
                  className={cn(
                    "absolute left-2 top-1/2 -translate-y-1/2 p-0.5 rounded-md",
                    "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                    "transition-colors",
                  )}
                  title={tSftp("pathRootTooltip")}
                  aria-label={tSftp("pathRootTooltip")}
                >
                  <Home className="h-3.5 w-3.5" />
                </button>
                <button
                  onClick={(event) => {
                    event.stopPropagation()
                    navigateHome()
                  }}
                  aria-label={tSftp("pathRootTooltip")}
                  className="shrink-0 whitespace-nowrap rounded-md px-1 py-0.5 leading-4 text-muted-foreground transition-colors hover:bg-accent hover:text-accent-foreground"
                >
                  /
                </button>
                {pathSegments.map((segment, index) => {
                  const segmentPath = `/${pathSegments.slice(0, index + 1).join("/")}`
                  const isLastSegment = index === pathSegments.length - 1
                  const isFileName = isEditorOpen && isLastSegment

                  return (
                    <div key={segmentPath} className="flex shrink-0 items-center gap-0.5">
                      <button
                        title={segmentPath}
                        aria-current={isLastSegment ? "location" : undefined}
                        disabled={isFileName}
                        onClick={(event) => {
                          event.stopPropagation()
                          if (isFileName) {
                            return
                          }
                          onNavigate(segmentPath)
                        }}
                        className={cn(
                          "max-w-56 shrink-0 truncate rounded-md px-1 py-0.5 leading-4 transition-colors",
                          isLastSegment
                            ? "font-medium text-foreground disabled:cursor-default"
                            : "text-muted-foreground hover:bg-accent hover:text-accent-foreground",
                        )}
                      >
                        {segment}
                      </button>
                      {index < pathSegments.length - 1 && <span className="text-muted-foreground/70">/</span>}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        </div>

        {!isEditingPath && !pathActions && <Button variant="ghost" size="icon-sm" onClick={editPath}
          title={tSftp("pathEdit")} aria-label={tSftp("pathEdit")}><Pencil /></Button>}
        {pathActions && <>
          <div className="hidden shrink-0 items-center gap-0.5 @xl/path:flex">
            {!isEditingPath && <Button variant="ghost" size="icon-sm" onClick={editPath}
              title={tSftp("pathEdit")} aria-label={tSftp("pathEdit")}><Pencil /></Button>}
            {pathActions.map(({ label, Icon, action }) => (
              <Button key={label} variant="ghost" size="icon-sm" className="text-muted-foreground"
                title={label} aria-label={label} onClick={() => void action()}><Icon /></Button>
            ))}
          </div>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="icon-sm" variant="ghost" className="@xl/path:hidden" title={tSftp("pathActions")} aria-label={tSftp("pathActions")}><MoreHorizontal /></Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem onSelect={editPath}><Pencil />{tSftp("pathEdit")}</DropdownMenuItem>
              {pathActions.map(({ label, Icon, action }) => (
                <DropdownMenuItem key={label} onSelect={() => void action()}><Icon />{label}</DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </>}
      </div>

      <div className="flex shrink-0 items-center gap-1">
        {transfers && <TransferTaskPanel transfers={transfers} />}

        {showActivityLogPane ? <ActivityLogPane compact /> : null}

        {onToggleFullscreen && (
          <Button
            variant="ghost"
            size="icon"
            className="h-7 w-7 rounded-md transition-colors text-muted-foreground hover:bg-accent hover:text-accent-foreground"
            onClick={onToggleFullscreen}
            title={isFullscreen ? tSftp("fullscreenExit") : tSftp("fullscreen")}
            aria-label={isFullscreen ? tSftp("fullscreenExit") : tSftp("fullscreen")}
          >
            {isFullscreen ? (
              <Minimize2 className="h-3.5 w-3.5" />
            ) : (
              <Maximize2 className="h-3.5 w-3.5" />
            )}
          </Button>
        )}

        {toolbarActions}

        {workspaceToolbar?.kind !== "sftp" && <Button
          variant="ghost"
          size="icon"
          className="h-7 w-7 rounded-md transition-colors text-muted-foreground hover:bg-accent hover:text-accent-foreground"
          onClick={onDisconnect}
          title={tSftp("close")}
          aria-label={tSftp("close")}
        >
          <X className="h-3.5 w-3.5" />
        </Button>}
      </div>
    </div>
  )
}
