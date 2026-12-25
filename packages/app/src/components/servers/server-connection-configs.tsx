import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { createPortal } from "react-dom"
import { useReducedMotion } from "motion/react"
import { useTranslation } from "react-i18next"
import { ArrowDown, ArrowUp, Copy, Edit, MoreHorizontal, Plus, Search, Server as ServerIcon, Share2, Terminal, Trash2 } from "lucide-react"
import { toast } from "sonner"
import { DndContext, DragOverlay, PointerSensor, closestCenter, useSensor, useSensors, type DragStartEvent } from "@dnd-kit/core"
import { SortableContext, arrayMove, rectSortingStrategy, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Button } from "@/components/ui/button"
import { ListScroll } from "@/components/ui/scroll-area"
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { GrantManager, GrantManagerDialog } from "@/components/sharing/grant-manager"
import { PageLoading } from "@/components/page-loading"
import { Spinner } from "@/components/ui/spinner"
import { serverGroupsApi, serversApi } from "@/lib/api/servers"
import { sshKeyApi, type SSHKeyApi } from "@/lib/api/ssh-keys"
import { NO_SSH_KEY_ID, type Server, type ServerGroup, type UpdateServerRequest } from "@/lib/server-types"
import { getServerIdentity } from "@/lib/server-utils"
import { requiresPassword, requiresPrivateKey } from "@/lib/ssh-auth-methods"
import { cn } from "@/lib/utils"
import { getErrorMessage } from "@/lib/error-utils"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { useServerConnectionList } from "@/hooks/use-server-connection-list"
import { preloadTerminalConnection } from "@/lib/terminal-preload"
import { formatRegionName } from "@/lib/region-display"
import { ServerSystemIcon } from "./server-system-icon"
import { ServerConnectionToolbar, type ServerViewMode } from "./server-connection-toolbar"
import { SERVER_GRID_CLASSNAME, ServerConnectionSummary, getServerItemClassName } from "./server-connection-item"
import { ServerEditor, type ServerDraft, type ServerEditorTarget } from "./server-editor"

export interface ServerConnectionConfigsApi extends Pick<typeof serversApi, "getById" | "list" | "create" | "update" | "delete" | "reorder" | "getStatistics"> {
  sharing?: boolean
  sshKeys: SSHKeyApi
  groups: {
    list: () => Promise<ServerGroup[]>
    create: (name: string) => Promise<ServerGroup>
  }
}

export const defaultServerConnectionConfigsApi: ServerConnectionConfigsApi = {
  ...serversApi, sshKeys: sshKeyApi, groups: serverGroupsApi, sharing: true,
}

const VIEW_KEY = "easyssh:servers:connection-configs:view-mode"

function readStoredViewMode(fallback: ServerViewMode): ServerViewMode {
  try {
    const mode = window.localStorage.getItem(VIEW_KEY)
    return mode === "list" || mode === "grid" ? mode : fallback
  } catch {
    return fallback
  }
}

function ConnectionCard({ server, viewMode, drag, disabled, canSort, onConnect, children }: {
  server: Server
  viewMode: ServerViewMode
  drag?: ReturnType<typeof useSortable>
  disabled?: boolean
  canSort?: boolean
  onConnect?: (server: Server) => void
  children?: ReactNode
}) {
  const { t, i18n } = useTranslation("servers")
  const { label: name, address, hasDistinctName } = getServerIdentity(server)
  const grid = viewMode === "grid"
  const tags = server.tags ?? []
  const regionLabel = formatRegionName(server.country_code, server.country || server.region, i18n.language)
  const connect = () => { if (!disabled) onConnect?.(server) }

  return (
    <article ref={drag?.setNodeRef} data-server-view={viewMode} inert={!drag}
      className={cn(getServerItemClassName(viewMode, false), "@container/row",
        grid ? "grid-cols-1 gap-1.5" : "grid-cols-1 sm:flex-row",
        drag ? "active:bg-surface-selected" : "pointer-events-none size-full bg-popover shadow-lg")}
      style={drag ? {
        transform: CSS.Transform.toString(drag.transform),
        transition: drag.transition,
        opacity: drag.isDragging ? 0.35 : 1,
        animationDelay: `${Math.min(drag.index * 50, 180)}ms`,
      } : undefined}>
      {/* 网格的命中区覆盖整张卡片，右下角的操作按钮独立响应。 */}
      <button ref={drag?.setActivatorNodeRef} {...drag?.attributes} {...drag?.listeners}
        type="button" disabled={disabled || !onConnect} aria-disabled={disabled || !onConnect}
        title={t("connectHint", { name })} aria-label={[t("connect"), name, hasDistinctName ? address : ""].filter(Boolean).join(" · ")}
        className={cn(
          "flex w-full min-w-0 flex-1 touch-pan-y select-none items-center gap-2.5 rounded text-left",
          grid
            ? "after:absolute after:inset-0 after:rounded-lg focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:-outline-offset-2 focus-visible:after:outline-ring"
            : "focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ring",
          canSort && "cursor-grab active:cursor-grabbing",
        )}
        onClick={event => { if (event.detail === 0 || window.matchMedia("(pointer: coarse)").matches) connect() }}
        onDoubleClick={() => { if (!window.matchMedia("(pointer: coarse)").matches) connect() }}>
        <span className={cn("grid min-w-0 grid-cols-[auto_minmax(0,1fr)] items-center gap-2.5", grid ? "w-full" : "w-full sm:w-[clamp(10rem,40cqw,17rem)] sm:shrink-0")}>
          <ServerConnectionSummary server={server} icon={<ServerSystemIcon server={server} size={20} />} />
        </span>
        {!grid && <>
          {server.group?.trim() && <span className="hidden shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground dark:text-detail-foreground @lg/row:inline-block">{server.group.trim()}</span>}
          {regionLabel && <span className="hidden shrink-0 text-xs text-muted-foreground @xl/row:inline-block">{regionLabel}</span>}
          {server.description?.trim() && ![name, address].includes(server.description.trim()) && <span className="hidden min-w-0 flex-1 truncate text-xs text-muted-foreground @2xl/row:block" title={server.description}>{server.description}</span>}
          {tags.length > 0 && <span className="ml-auto hidden min-w-0 max-w-36 truncate text-xs text-muted-foreground @xl/row:block" title={tags.join(" · ")}>{tags.join(" · ")}</span>}
        </>}
      </button>
      <div className={cn("flex shrink-0 items-center gap-1", grid ? "justify-between pt-1" : "justify-end")}>
        {grid && (
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            {server.group?.trim() && (
              <span className="max-w-24 truncate rounded bg-muted px-1.5 py-0.5 text-[11px] font-medium text-muted-foreground dark:text-detail-foreground" title={server.group.trim()}>
                {server.group.trim()}
              </span>
            )}
            {regionLabel && (
              <span className="truncate text-xs text-muted-foreground" title={regionLabel}>
                {regionLabel}
              </span>
            )}
          </div>
        )}
        <div className="relative z-10 ml-auto flex shrink-0 items-center gap-0.5">
          {onConnect && <Button size="sm" variant="ghost" className="px-2 font-medium text-muted-foreground dark:text-foreground hover:bg-surface-selected hover:text-foreground pointer-coarse:min-h-10" onClick={connect} disabled={disabled}>
            <Terminal className="size-3.5" />{t("connect")}
          </Button>}
          {children ?? <span className="grid size-8 place-items-center text-muted-foreground pointer-coarse:size-10"><MoreHorizontal className="size-4" /></span>}
        </div>
      </div>
    </article>
  )
}

function ConnectionRow({ server, viewMode, sharing, disabled, canSort, first, last, onConnect, onEdit, onDelete, onMove }: {
  server: Server
  viewMode: ServerViewMode
  sharing?: boolean
  disabled: boolean
  canSort: boolean
  first: boolean
  last: boolean
  onConnect?: (server: Server) => void
  onEdit: (target: ServerEditorTarget, opener: HTMLButtonElement | null) => void
  onDelete: (server: Server, opener: HTMLButtonElement | null) => void
  onMove: (direction: number) => void
}) {
  const { t } = useTranslation("servers")
  const { t: tSharing } = useTranslation("sharing")
  const [shareOpen, setShareOpen] = useState(false)
  const openingDialog = useRef(false)
  const actionTrigger = useRef<HTMLButtonElement>(null)
  const reduceMotion = useReducedMotion()
  const drag = useSortable({ id: server.id, disabled: !canSort, transition: reduceMotion ? null : { duration: 250, easing: "ease" } })
  const { label: name } = getServerIdentity(server)
  const edit = (kind: "edit" | "duplicate") => {
    openingDialog.current = true
    onEdit({ kind, server }, actionTrigger.current)
  }

  return (
    <>
      <ConnectionCard server={server} viewMode={viewMode} drag={drag} disabled={disabled} canSort={canSort} onConnect={onConnect}>
        <DropdownMenu modal={false}>
          <DropdownMenuTrigger asChild>
            <Button ref={actionTrigger} variant="ghost" size="icon-sm" disabled={disabled} className="text-muted-foreground pointer-coarse:size-10" aria-label={`${t("connectionActions")} · ${name}`} title={t("connectionActions")}><MoreHorizontal /></Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" onCloseAutoFocus={event => {
            if (openingDialog.current) {
              event.preventDefault()
              openingDialog.current = false
            }
          }}>
            <DropdownMenuItem onSelect={() => edit("edit")}><Edit />{t("tooltipEdit")}</DropdownMenuItem>
            {sharing && <DropdownMenuItem onSelect={() => { openingDialog.current = true; setShareOpen(true) }}>
              <Share2 />{tSharing("share")}
            </DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => edit("duplicate")}><Copy />{t("tooltipDuplicate")}</DropdownMenuItem>
            <DropdownMenuItem disabled={!canSort || first} onSelect={() => onMove(-1)}><ArrowUp />{t("moveEarlier")}</DropdownMenuItem>
            <DropdownMenuItem disabled={!canSort || last} onSelect={() => onMove(1)}><ArrowDown />{t("moveLater")}</DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" onSelect={() => { openingDialog.current = true; onDelete(server, actionTrigger.current) }}><Trash2 />{t("tooltipDelete")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </ConnectionCard>
      {sharing && <GrantManagerDialog
        server={server}
        open={shareOpen}
        onOpenChange={setShareOpen}
        restoreFocus={() => actionTrigger.current?.focus({ preventScroll: true })}
      />}
    </>
  )
}

const createTarget: ServerEditorTarget = { kind: "create" }

export function ServerConnectionConfigs({ onConnect, defaultViewMode = "list", serverApi, ready: externalReady, toolbarActions, onCloseServerCreation }: {
  onConnect?: (server: Server) => void
  defaultViewMode?: ServerViewMode
  serverApi: ServerConnectionConfigsApi
  ready?: boolean
  toolbarActions?: ReactNode
  onCloseServerCreation?: () => void
}) {
  const { t, i18n } = useTranslation("servers")
  const { t: tSharing } = useTranslation("sharing")
  const authReady = useAuthReady()
  const reduceMotion = useReducedMotion()
  const ready = externalReady ?? authReady.ready
  const [search, setSearch] = useState("")
  const [group, setGroup] = useState("all")
  const [groups, setGroups] = useState<ServerGroup[]>([])
  const [groupError, setGroupError] = useState(false)
  const [groupRevision, setGroupRevision] = useState(0)
  const [localEditor, setEditor] = useState<ServerEditorTarget | null>(null)
  const editor = onCloseServerCreation ? createTarget : localEditor
  const [removing, setRemoving] = useState<Server | null>(null)
  const [view, setView] = useState(() => readStoredViewMode(defaultViewMode))
  const [draggedServer, setDraggedServer] = useState<Server | null>(null)
  const [saving, setSaving] = useState(false)
  const isZh = i18n.language.toLowerCase().startsWith("zh")
  const scrollRef = useRef<HTMLDivElement>(null)
  const loadMoreRef = useRef<HTMLDivElement>(null)
  const newServerButton = useRef<HTMLButtonElement>(null)
  const dialogOpener = useRef<HTMLButtonElement | null>(null)
  const restoreFocus = () => {
    const opener = dialogOpener.current
    const target = opener?.isConnected && !opener.disabled ? opener : newServerButton.current
    target?.focus({ preventScroll: true })
    dialogOpener.current = null
  }
  const removalIdentity = removing ? getServerIdentity(removing) : null
  const busy = saving || !!draggedServer || !!editor || !!removing
  const list = useServerConnectionList({ api: serverApi, ready, search, group, busy })
  const { servers, statistics, loading, loadingMore, hasMore, error, loadMore, searchPending } = list
  const visible = servers.length > 0 || hasMore
  const filtered = !!search.trim() || group !== "all"
  const disabled = saving || loading || searchPending
  const canSort = !disabled && !loadingMore && !error && !editor && !removing
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 8 } }))

  useEffect(() => {
    void preloadTerminalConnection().catch(() => undefined)
  }, [])

  useEffect(() => {
    try { window.localStorage.setItem(VIEW_KEY, view) } catch { /* Storage may be unavailable. */ }
  }, [view])

  useEffect(() => {
    const root = scrollRef.current
    const target = loadMoreRef.current
    if (!root || !target || loading || loadingMore || error || !hasMore || busy || searchPending || typeof IntersectionObserver === "undefined") return
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) void loadMore()
    }, { root, rootMargin: "0px 0px 160px 0px" })
    observer.observe(target)
    return () => observer.disconnect()
  }, [error, hasMore, searchPending, loadMore, loading, loadingMore, busy])

  useEffect(() => {
    if (!ready) return
    let active = true
    serverApi.groups.list().then(items => {
      if (!active) return
      setGroupError(false)
      setGroups(items)
    }).catch(() => { if (active) setGroupError(true) })
    return () => { active = false }
  }, [ready, serverApi, statistics, groupRevision])

  const groupFilters = useMemo(() => {
    const counts = statistics?.by_group ?? {}
    return groups.filter(item => (counts[item.id] ?? 0) > 0 || item.id === group)
      .map(item => [item.id, item.name, counts[item.id] ?? 0] as const)
      .sort(([, a], [, b]) => a.localeCompare(b, i18n.language))
  }, [groups, statistics, group, i18n.language])

  async function resolveGroup(name: string) {
    if (!name) return ""
    const existing = groups.find(item => item.name === name) ?? (await serverApi.groups.list()).find(item => item.name === name)
    if (existing) return existing.id
    const created = await serverApi.groups.create(name)
    setGroups(current => [...current.filter(item => item.id !== created.id), created])
    return created.id
  }

  async function saveServer(draft: ServerDraft) {
    if (!editor || saving) throw new Error(t("toastEditNotFound"))
    setSaving(true)
    list.cancelPendingPage()
    try {
      const data = {
        name: draft.name, host: draft.host, port: Number(draft.port), username: draft.username,
        auth_method: draft.authMethod, group_id: await resolveGroup(draft.group),
        jump_server_id: draft.jumpServer, tags: draft.tags, description: draft.description,
      }
      const needsPassword = requiresPassword(draft.authMethod)
      const savePassword = needsPassword && !draft.clearPassword && !!draft.password
      const needsKey = requiresPrivateKey(draft.authMethod)
      if (editor.kind === "edit") {
        const previous = editor.server
        const changes: UpdateServerRequest = { ...data }
        if (needsKey) changes.ssh_key_id = draft.sshKeyId || NO_SSH_KEY_ID
        if (savePassword) changes.password = draft.password
        else if (previous.has_password && (draft.clearPassword || !needsPassword)) changes.password = ""
        const updated = await serverApi.update(previous.id, changes)
        list.setServers(current => current.map(item => item.id === previous.id ? updated : item))
        if (serverApi.sharing && (
          previous.jump_server_id !== updated.jump_server_id || previous.host !== updated.host || previous.port !== updated.port ||
          previous.username !== updated.username || previous.auth_method !== updated.auth_method || changes.password !== undefined ||
          (changes.ssh_key_id !== undefined && changes.ssh_key_id !== previous.ssh_key_id)
        )) {
          toast(tSharing("reviewAfterEdit"), { action: {
            label: tSharing("reviewGrants"),
            onClick: () => window.dispatchEvent(new CustomEvent("easyssh:review-sharing", { detail: { serverId: previous.id } })),
          } })
        }
        toast.success(t("toastUpdateSuccess"))
        if (filtered) void list.reload()
        void list.refreshStatistics()
        return updated
      } else {
        const created = await serverApi.create({
          ...data,
          ...(needsKey && draft.sshKeyId ? { ssh_key_id: draft.sshKeyId } : {}),
          ...(savePassword ? { password: draft.password } : {}),
        })
        toast.success(t("toastCreateSuccess"))
        void list.reload()
        void list.refreshStatistics()
        return created
      }
    } finally {
      setSaving(false)
    }
  }

  async function saveAndConnectServer(draft: ServerDraft) {
    const saved = await saveServer(draft)
    if (saved) onConnect?.(saved)
  }

  async function remove() {
    if (!removing || saving) return
    setSaving(true)
    list.cancelPendingPage()
    try {
      await serverApi.delete(removing.id)
      list.remove(removing.id)
      setRemoving(null)
      toast.success(t("toastDeleteSuccess"))
      void list.refreshStatistics()
    } catch (cause) {
      toast.error(getErrorMessage(cause, t("toastDeleteFailed")))
    } finally {
      setSaving(false)
    }
  }

  function startDrag(event: DragStartEvent) {
    const server = servers.find(item => item.id === event.active.id)
    if (!canSort || !server) return
    list.cancelPendingPage()
    setDraggedServer(server)
  }

  async function move(from: number, to: number) {
    if (!canSort || from === to || !servers[from] || !servers[to]) return
    const ordered = arrayMove(servers, from, to)
    setSaving(true)
    list.cancelPendingPage()
    list.setServers(ordered)
    try {
      await serverApi.reorder(ordered.map(item => item.id))
      toast.success(t("toastSortSaved"))
    } catch (cause) {
      list.setServers(servers)
      toast.error(getErrorMessage(cause, t("toastSortSaveFailed")))
    } finally {
      setSaving(false)
    }
  }

  return <>
    <div data-server-connection-configs className="flex h-full min-w-0 flex-col overflow-hidden bg-background text-foreground motion-safe:transition-colors">
      <DashboardPageContent className="workspace-constrained min-h-0 gap-3">
        <ServerConnectionToolbar search={search} onSearchChange={setSearch} viewMode={view} onViewModeChange={setView}
          total={statistics?.total ?? (loading ? "—" : servers.length)} groups={groupFilters} activeGroup={group}
          onGroupChange={setGroup} disabled={saving || !!draggedServer} actions={<>
            {toolbarActions}
            {serverApi.sharing && <GrantManager />}
            <Button ref={newServerButton} disabled={saving} onClick={() => {
              dialogOpener.current = newServerButton.current
              setEditor(createTarget)
            }}><Plus />{t("addServer")}</Button>
          </>} />
        {groupError && <div role="alert" className="flex items-center gap-2 text-sm text-negative">
          {t("groupFailed")}<Button size="sm" variant="link" onClick={() => setGroupRevision(value => value + 1)}>{t("retryLoad")}</Button>
        </div>}
        {loading && <PageLoading className="min-h-28 flex-none py-6" label={t("loadingList")} />}
        {!loading && visible && (
          <ListScroll outside ref={scrollRef} aria-busy={loadingMore || searchPending} className="flex-1">
            <DndContext
              sensors={sensors}
              collisionDetection={closestCenter}
              accessibility={isZh ? {
                screenReaderInstructions: { draggable: "按空格键抓起可排序项，使用方向键调整顺序，再次按空格确认或按 Esc 取消。" },
                announcements: {
                  onDragStart: () => "已开始拖动排序。",
                  onDragOver: () => "正在移动排序位置。",
                  onDragEnd: () => "已完成排序。",
                  onDragCancel: () => "已取消排序。",
                },
              } : undefined}
              onDragStart={startDrag}
              onDragCancel={() => setDraggedServer(null)}
              onDragEnd={({ active, over }) => {
                setDraggedServer(null)
                if (over) void move(servers.findIndex(item => item.id === active.id), servers.findIndex(item => item.id === over.id))
              }}
            >
              <SortableContext items={servers.map(item => item.id)} strategy={view === "grid" ? rectSortingStrategy : verticalListSortingStrategy}>
                <div className={view === "grid" ? SERVER_GRID_CLASSNAME : "divide-y divide-divider"}>
                  {servers.map((server, index) => <ConnectionRow key={server.id} server={server} viewMode={view} sharing={serverApi.sharing}
                    first={index === 0} last={index === servers.length - 1} onMove={direction => void move(index, index + direction)}
                    disabled={disabled} canSort={canSort} onConnect={onConnect}
                    onEdit={(target, opener) => { dialogOpener.current = opener; setEditor(target) }}
                    onDelete={(target, opener) => { dialogOpener.current = opener; setRemoving(target) }} />)}
                </div>
              </SortableContext>
              {typeof document !== "undefined" && createPortal(<DragOverlay adjustScale={false} dropAnimation={reduceMotion ? null : undefined}>
                {draggedServer && <ConnectionCard server={draggedServer} viewMode={view} onConnect={onConnect} />}
              </DragOverlay>, document.body)}
            </DndContext>
            {hasMore && !error && <div ref={loadMoreRef} className="flex min-h-12 items-center justify-center">
              {loadingMore ? <Spinner aria-label={t("loadingList")} /> :
                <Button variant="ghost" size="sm" disabled={busy || searchPending} onClick={() => void loadMore()}>{t("loadMore")}</Button>}
            </div>}
          </ListScroll>
        )}
        {!!error && <div role="alert" className="flex max-h-32 shrink-0 items-center justify-center gap-3 overflow-auto py-3 text-sm text-negative">
          <span className="min-w-0 [overflow-wrap:anywhere]">{getErrorMessage(error, t("toastLoadFailed"))}</span>
          <Button variant="outline" size="sm" disabled={loading || loadingMore || busy} onClick={() => void list.retry()}>{t("retryLoad")}</Button>
        </div>}
        {!loading && !error && !visible && <div className="flex min-h-0 flex-col items-center gap-3 overflow-auto py-8 text-center text-sm text-muted-foreground">
          {filtered ? <Search className="size-5" /> : <ServerIcon className="size-5" />}
          {t(filtered ? "emptyFilteredTitle" : "emptyAllTitle")}
          {filtered && <Button variant="outline" size="sm" onClick={() => { setSearch(""); setGroup("all") }}>{t("filterResetButton")}</Button>}
        </div>}
      </DashboardPageContent>
    </div>
    {editor && <ServerEditor target={editor} api={serverApi} onSave={saveServer} onSaveAndConnect={onConnect ? saveAndConnectServer : undefined} onClose={onCloseServerCreation ?? (() => setEditor(null))} restoreFocus={restoreFocus}
      groups={groups.map(item => item.name).sort((a, b) => a.localeCompare(b, i18n.language))}
      tags={Object.keys(statistics?.by_tag ?? {}).sort((a, b) => a.localeCompare(b, i18n.language))} />}
    <AlertDialog open={!!removing} onOpenChange={open => { if (!open && !saving) setRemoving(null) }}>
      <AlertDialogContent onCloseAutoFocus={event => { event.preventDefault(); restoreFocus() }}>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("tooltipDelete")}</AlertDialogTitle>
          <AlertDialogDescription>{t("confirmDelete")}</AlertDialogDescription>
        </AlertDialogHeader>
        {removalIdentity && <div className="space-y-0.5 rounded-md bg-surface-hover px-3 py-2 text-sm [overflow-wrap:anywhere]">
          <p className="font-medium">{removalIdentity.label}</p>
          {removalIdentity.hasDistinctName && <code className="text-xs text-muted-foreground dark:text-detail-foreground">{removalIdentity.address}</code>}
        </div>}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={saving}>{t("quickFormCancelButton")}</AlertDialogCancel>
          <Button variant="destructive" disabled={saving} onClick={() => void remove()}>{t("tooltipDelete")}</Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </>
}
