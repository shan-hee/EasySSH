import { ListScroll } from "@/components/ui/scroll-area"
import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Link } from "react-router-dom"
import {
  AlertCircle, ArrowLeft, ArrowDown, Check, ChevronDown, ExternalLink, Loader2,
  MessageSquare, Pencil, Plus, Settings2, Trash2, Users, X,
} from "lucide-react"
import { toast } from "sonner"
import { PageHeader } from "@/components/page-header"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { DashboardPageContent } from "@/components/dashboard-page-content"
import { Button } from "@/components/ui/button"
import { SearchInput } from "@/components/ui/input"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectSeparator, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS } from "@/components/ui/form-dialog"
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { chatConnectionsApi, type ChatBindRequest, type ChatConnection, type ChatSession } from "@/lib/api/chat-connections"
import { ConnectionForm } from "@/components/chat-connections/connection-form"
import { ChannelIcon } from "@/components/chat-connections/channel-icon"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { cn } from "@/lib/utils"
import { useRuntime } from "@/shell/runtime"
import { PageLoading } from "@/components/page-loading"

type Provider = ChatConnection["provider"]
type EditorState =
  | { mode: "new"; provider?: Provider }
  | { mode: "edit"; connection: ChatConnection }
  | null

export default function ChatConnectionsPage() {
  const { t } = useTranslation("chatConnections")
  const { runtime } = useRuntime()
  const queryClient = useQueryClient()
  const [query, setQuery] = useState("")
  const [filter, setFilter] = useState("all")
  const [saving, setSaving] = useState(false)
  const [activeChatId, setActiveChatId] = useState<string | null>(null)
  const [sessionId, setSessionId] = useState<string | null>(null)
  const [managing, setManaging] = useState<string | null>(null)
  const [editor, setEditor] = useState<EditorState>(null)
  // Narrow screens inside chat view show either the session list or the conversation.
  const [mobileChat, setMobileChat] = useState(false)
  const sidebar = useSidebarWidth()
  const web = runtime?.profile === "web"

  const connections = useQuery({
    queryKey: queryKeys.chatConnections.list,
    queryFn: chatConnectionsApi.list,
    enabled: web,
    refetchInterval: 5000,
  })
  const connectionList = useMemo(() => connections.data ?? [], [connections.data])
  const activeConnection = activeChatId
    ? connectionList.find((item) => item.id === activeChatId) ?? null
    : null
  const managed = connectionList.find((item) => item.id === managing) ?? null

  const sessions = useQuery({
    queryKey: queryKeys.chatConnections.sessions(activeConnection?.id ?? ""),
    queryFn: () => chatConnectionsApi.sessions(activeConnection!.id),
    enabled: Boolean(activeConnection),
    refetchInterval: 5000,
  })
  const detail = useQuery({
    queryKey: queryKeys.chatConnections.detail(activeConnection?.id ?? ""),
    queryFn: () => chatConnectionsApi.detail(activeConnection!.id),
    enabled: Boolean(activeConnection),
    refetchInterval: 5000,
  })
  const requests = detail.data?.requests ?? []
  const session = sessions.data?.find((item) => item.id === sessionId) ?? sessions.data?.[0]

  // Pin the visible conversation even if a different one moves to the top during polling.
  useEffect(() => {
    if (session && session.id !== sessionId) setSessionId(session.id)
  }, [session, sessionId])

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: queryKeys.chatConnections.root })
  }

  const openChannelChat = (connection: ChatConnection, targetSessionId?: string | null) => {
    setActiveChatId(connection.id)
    setSessionId(targetSessionId ?? null)
    setMobileChat(Boolean(targetSessionId))
  }

  if (!web) return <p className="p-4 text-sm text-muted-foreground">{t("webOnly")}</p>

  const needle = query.toLocaleLowerCase().trim()
  const visible = connectionList.filter(item =>
    (filter === "all" || item.status === filter) &&
    [item.name, botLabel(item), t(`providers.${item.provider}`)].some(value => value?.toLocaleLowerCase().includes(needle))
  )

  return (
    <>
      <PageHeader title={t("title")} />
      <DashboardPageContent className={cn("workspace-constrained", activeConnection ? "min-h-0" : "min-h-auto")}>
        {connections.isPending && <PageLoading />}

        {connections.isError && (
          <div role="alert" className="flex items-center gap-3 text-sm text-negative">
            {t("loadFailed")}
            <Button variant="outline" size="sm" onClick={() => void connections.refetch()}>
              {t("retry")}
            </Button>
          </div>
        )}

        {connections.data?.length === 0 && (
          <section className="space-y-5">
            <h2 className="workspace-section-heading">{t("empty")}</h2>
            <p className="text-sm text-muted-foreground">{t("emptyHelp")}</p>
            <div className="divide-y divide-divider">
              {(["telegram", "feishu"] as const).map(provider => (
                <div key={provider} className="flex flex-wrap items-center gap-4 py-5">
                  <ChannelIcon provider={provider} size="lg" />
                  <div className="min-w-0 flex-1 basis-52 space-y-1">
                    <h3 className="text-sm font-semibold">{t(`providers.${provider}`)}</h3>
                    <FormDialogHint ariaLabel={t(`setupHelp.${provider}`)}>{t(`setupHelp.${provider}`)}</FormDialogHint>
                  </div>
                  <Button variant="outline" onClick={() => setEditor({ mode: "new", provider })}>
                    <Plus />{t(provider === "telegram" ? "connectTelegram" : "connectFeishu")}
                  </Button>
                </div>
              ))}
            </div>
          </section>
        )}

        {connectionList.length > 0 && !activeConnection && (
          <div className="@container/channels flex w-full flex-1 flex-col gap-4">
            <div className="flex flex-wrap items-center gap-3">
              <SearchInput className="h-9 flex-1 basis-52 sm:max-w-xs" aria-label={t("search")}
                placeholder={t("search")} value={query} onChange={event => setQuery(event.target.value)} />
              <Select value={filter} onValueChange={setFilter}>
                <SelectTrigger className="w-fit" aria-label={t("filterStatus")}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="all">{t("allStatuses")} · {connectionList.length}</SelectItem>
                  {(["connected", "connecting", "error", "disabled"] as const).map(status => (
                    <SelectItem key={status} value={status}>{t(`connectionStatus.${status}`)} · {connectionList.filter(row => row.status === status).length}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button className="ml-auto" onClick={() => setEditor({ mode: "new" })}><Plus />{t("create")}</Button>
            </div>
            {visible.length === 0 ? (
              <div className="flex flex-wrap items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
                {t("noMatch")}
                <Button variant="outline" size="sm" onClick={() => { setQuery(""); setFilter("all") }}>{t("clearFilters")}</Button>
              </div>
            ) : (
              <ListScroll outside key={JSON.stringify([query, filter])} className="min-h-44 grow basis-0" contentClassName="divide-y divide-divider">
                {visible.map(item => (
                  <ChannelRow
                    key={item.id}
                    connection={item}
                    onOpenChat={target => openChannelChat(item, target)}
                    onManage={() => setManaging(item.id)}
                    onEdit={() => setEditor({ mode: "edit", connection: item })}
                  />
                ))}
              </ListScroll>
            )}
          </div>
        )}
        {/* 二级视图：沉浸式原生聊天气泡舞台 */}
        {activeConnection && (
          <div className="flex min-h-0 flex-1 flex-col gap-3">
            {/* 顶部返回与渠道上下文栏 */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 pb-1">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 gap-1.5 px-2 text-xs"
                  onClick={() => {
                    setActiveChatId(null)
                    setSessionId(null)
                    setMobileChat(false)
                  }}
                >
                  <ArrowLeft className="size-3.5" />
                  <span>{t("backToChannels")}</span>
                </Button>
                <ChannelIcon provider={activeConnection.provider} size="sm" />
                <Select
                  value={activeConnection.id}
                  onValueChange={(value) => {
                    if (value === NEW_CONNECTION) return setEditor({ mode: "new" })
                    setActiveChatId(value)
                    setSessionId(null)
                    setMobileChat(false)
                  }}
                >
                  <SelectTrigger size="sm" className="h-8 min-w-0 max-w-60 border-none bg-transparent px-1.5 font-medium shadow-none hover:bg-muted/60" aria-label={t("connection")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {connectionList.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        <StatusDot status={item.status} />
                        {item.name}
                        <span className="text-xs text-muted-foreground">{t(`providers.${item.provider}`)}</span>
                      </SelectItem>
                    ))}
                    <SelectSeparator />
                    <SelectItem value={NEW_CONNECTION}>
                      <Plus className="size-4" />
                      {t("create")}
                    </SelectItem>
                  </SelectContent>
                </Select>
                <ConnectionStatus status={activeConnection.status} />
                <span className="hidden truncate text-xs text-muted-foreground sm:inline">
                  {botLabel(activeConnection)}
                </span>
              </div>

              <div className="flex items-center gap-1.5">
                {botLink(activeConnection) && <Button type="button" variant="ghost" size="sm" className="h-8 gap-1.5 px-2.5 text-xs" asChild>
                  <a href={botLink(activeConnection)} target="_blank" rel="noreferrer">
                    <span>{t("openBotShort")}</span>
                    <ExternalLink className="size-3" />
                  </a>
                </Button>}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 gap-1.5 px-2.5 text-xs"
                  onClick={() => setManaging(activeConnection.id)}
                >
                  <Settings2 className="size-3.5" />
                  <span>{t("manage")}</span>
                </Button>
              </div>
            </div>

            {activeConnection.last_error ? (
              <div role="alert" className="flex shrink-0 items-start gap-2 rounded-md bg-destructive/[0.06] px-3.5 py-2 text-xs text-destructive">
                <AlertCircle className="mt-0.5 size-3.5 shrink-0" />
                <span className="break-words">{activeConnection.last_error}</span>
              </div>
            ) : null}

            {/* 原生聊天气泡双栏舞台 */}
            <div
              ref={sidebar.container}
              className="@container/chat flex min-h-0 flex-1 overflow-hidden"
              style={{ "--chat-sidebar": `${sidebar.width}px` } as CSSProperties}
            >
              <aside className={cn("relative w-full shrink-0 flex-col @2xl/chat:flex @2xl/chat:w-[min(var(--chat-sidebar),calc(100%-20rem))] @2xl/chat:border-r", mobileChat ? "hidden" : "flex")}>
                <ListScroll className="flex-1">
                  {detail.isError && <RetryRow onRetry={() => void detail.refetch()} />}
                  {sessions.isError && <RetryRow onRetry={() => void sessions.refetch()} />}
                  {requests.length > 0 && <BindRequests connection={activeConnection} requests={requests} />}
                  {sessions.isPending && <PageLoading className="min-h-0 py-8" />}
                  {sessions.data?.length === 0 && requests.length === 0 && <Invite connection={activeConnection} />}
                  {sessions.data?.map((item) => (
                    <button
                      type="button"
                      key={item.id}
                      aria-current={item.id === session?.id ? "true" : undefined}
                      onClick={() => {
                        setSessionId(item.id)
                        setMobileChat(true)
                      }}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-md px-3.5 py-2.5 text-left transition-colors hover:bg-surface-hover",
                        item.id === session?.id && "bg-surface-selected hover:bg-surface-selected",
                      )}
                    >
                      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground">
                        {initial(item.display_name)}
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-baseline justify-between gap-2">
                          <span className="truncate text-sm font-medium">{item.display_name || t("unnamed")}</span>
                          <time className="shrink-0 text-xs tabular-nums text-muted-foreground">{shortTime(item.updated_at)}</time>
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {busyStatuses.has(item.status) ? t(`sessionStatus.${item.status}`) : item.preview}
                        </span>
                      </span>
                    </button>
                  ))}
                </ListScroll>
                <div
                  role="separator"
                  aria-orientation="vertical"
                  tabIndex={0}
                  aria-label={t("resizeSidebar")}
                  aria-valuemin={SIDEBAR_MIN}
                  aria-valuemax={SIDEBAR_MAX}
                  aria-valuenow={sidebar.width}
                  className="absolute inset-y-0 -right-1 z-10 hidden w-2 cursor-col-resize touch-none hover:bg-primary/20 focus-visible:bg-primary/20 focus-visible:outline-none @2xl/chat:block"
                  {...sidebar.handle}
                />
              </aside>

              <div className={cn("min-w-0 flex-1 @2xl/chat:flex", mobileChat ? "flex" : "hidden")}>
                {session ? (
                  <ChatTranscript
                    key={`${activeConnection.id}:${session.id}`}
                    connection={activeConnection}
                    session={session}
                    onBack={() => setMobileChat(false)}
                  />
                ) : (
                  <div className="flex flex-1 flex-col items-center justify-center gap-2 p-6 text-center text-sm text-muted-foreground">
                    <MessageSquare className="size-6 opacity-40" />
                    <span>{t("selectSession")}</span>
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
      </DashboardPageContent>

      {/* 右侧滑出管理抽屉：启停、绑定账号解绑、编辑与删除 */}
      <Sheet open={managed !== null} onOpenChange={(open) => { if (!open) setManaging(null) }}>
        <SheetContent side="right" className="flex w-[min(520px,95vw)] flex-col gap-0 p-0 sm:max-w-lg">
          <SheetHeader className="shrink-0 border-b border-divider px-5 py-4 pr-12 text-left">
            <div className="flex items-center gap-2.5">
              {managed ? <ChannelIcon provider={managed.provider} size="sm" /> : null}
              <SheetTitle className="truncate">{managed?.name ?? t("title")}</SheetTitle>
            </div>
            <SheetDescription className="truncate">
              {managed ? `${t(`providers.${managed.provider}`)} · ${botLabel(managed)} · ${t(`connectionStatus.${managed.status}`)}` : ""}
            </SheetDescription>
          </SheetHeader>
          <ListScroll className="flex-1" contentClassName="p-5">
            {managed && (
              <ConnectionDetail
                key={managed.id}
                id={managed.id}
                onEdit={(item) => {
                  setManaging(null)
                  setEditor({ mode: "edit", connection: item })
                }}
                onDeleted={() => {
                  if (activeChatId === managed.id) {
                    setActiveChatId(null)
                    setSessionId(null)
                  }
                  setManaging(null)
                }}
              />
            )}
          </ListScroll>
        </SheetContent>
      </Sheet>

      <Dialog open={editor !== null} onOpenChange={(open) => { if (!open && !saving) setEditor(null) }}>
        <DialogContent showCloseButton={!saving} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-[var(--reading-width)]`}>
          {editor !== null && (
            <ConnectionForm
              key={editor.mode === "new" ? `new-${editor.provider ?? "telegram"}` : editor.connection.id}
              connection={editor.mode === "edit" ? editor.connection : undefined}
              initialProvider={editor.mode === "new" ? editor.provider : undefined}
              busy={saving}
              setBusy={setSaving}
              onSaved={async (value) => {
                setEditor(null)
                toast.success(t("saved"))
                if (activeChatId) setActiveChatId(value.id)
                await refresh()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}

function ChannelRow({
  connection, onOpenChat, onManage, onEdit,
}: {
  connection: ChatConnection
  onOpenChat: (sessionId?: string | null) => void
  onManage: () => void
  onEdit: () => void
}) {
  const { t } = useTranslation("chatConnections")
  const queryClient = useQueryClient()
  const [toggling, setToggling] = useState(false)
  const [expanded, setExpanded] = useState(false)
  const detail = useQuery({
    queryKey: queryKeys.chatConnections.detail(connection.id),
    queryFn: () => chatConnectionsApi.detail(connection.id),
    refetchInterval: 15_000,
  })
  const sessions = useQuery({
    queryKey: queryKeys.chatConnections.sessions(connection.id),
    queryFn: () => chatConnectionsApi.sessions(connection.id),
    refetchInterval: expanded ? 10_000 : false,
    enabled: expanded,
  })
  const bindings = detail.data?.bindings.filter(binding => !binding.revoked_at)
  const account = botLabel(connection)
  const link = botLink(connection)
  const provider = t(`providers.${connection.provider}`)
  const platform = [provider, account !== connection.name && account !== provider ? account : ""].filter(Boolean).join(" · ")
  const requests = detail.data?.requests ?? []
  const toggle = async (enabled: boolean) => {
    if (toggling) return
    setToggling(true)
    try {
      await chatConnectionsApi.setEnabled(connection.id, enabled)
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.chatConnections.list }),
        queryClient.invalidateQueries({ queryKey: queryKeys.chatConnections.detail(connection.id) }),
      ])
    } catch (error) {
      toast.error(getErrorMessage(error, t("actionFailed")))
    } finally {
      setToggling(false)
    }
  }
  return (
    <article className="min-w-0 space-y-3 py-4">
      <div className="grid min-w-0 items-center gap-3 @3xl/channels:grid-cols-[minmax(0,1fr)_auto]">
        <div className="min-w-0 space-y-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ChannelIcon provider={connection.provider} />
            <button type="button" className="max-w-full truncate rounded-sm text-sm font-semibold underline-offset-4 hover:underline focus-visible:outline-2 focus-visible:outline-ring" title={connection.name} onClick={() => onOpenChat()}>
              {connection.name}
            </button>
            <ConnectionStatus status={connection.status} />
          </div>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            {link ? (
              <a className="inline-flex max-w-full items-center gap-1 rounded-sm underline-offset-4 hover:text-foreground hover:underline focus-visible:outline-2 focus-visible:outline-ring" target="_blank" rel="noreferrer" href={link} title={platform}>
                <span className="truncate">{platform}</span><ExternalLink className="size-3 shrink-0" />
              </a>
            ) : <span className="max-w-full truncate">{platform}</span>}
            <span className={connection.permission_mode === "balanced" ? "text-caution" : undefined}>{t(`modes.${connection.permission_mode}`)}</span>
            <span className="tabular-nums">{t("serverCount", { count: connection.server_ids.length })}</span>
            {bindings && <span className="tabular-nums">{t("bindingCount", { count: bindings.length })}</span>}
            {requests.length > 0 && <span className="font-medium text-caution">{t("summaryPending", { count: requests.length })}</span>}
          </div>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <Switch className="mr-2" checked={connection.enabled} disabled={toggling}
            aria-label={`${connection.name} · ${t("enabled")}`} onCheckedChange={value => void toggle(value)} />
          <Button size="sm" variant="outline" onClick={() => onOpenChat()}><MessageSquare />{t("openChat")}</Button>
          <Button size="sm" variant="ghost" onClick={onManage}><Settings2 />{t("manage")}</Button>
          <Button size="icon-sm" variant="ghost" onClick={onEdit} title={t("edit")} aria-label={t("edit")}><Pencil /></Button>
          <Button size="icon-sm" variant="ghost" onClick={() => setExpanded(!expanded)} aria-expanded={expanded}
            title={t("latestSession")} aria-label={t("latestSession")}>
            <ChevronDown className={expanded ? "rotate-180" : ""} />
          </Button>
        </div>
      </div>
      {connection.last_error && <p role="alert" className="break-words text-xs leading-5 text-negative">{connection.last_error}</p>}
      {detail.isError && <RetryRow onRetry={() => void detail.refetch()} />}
      {requests.length > 0 && <BindRequests connection={connection} requests={requests} />}
      {expanded && (
        <div className="space-y-0.5 pt-1 text-sm">
          <p className="pb-2 pt-3 text-xs text-muted-foreground">{t("latestSession")}</p>
          {sessions.isPending && <PageLoading className="min-h-0 py-4" />}
          {sessions.isError && <RetryRow onRetry={() => void sessions.refetch()} />}
          {sessions.data?.length === 0 && <Invite connection={connection} />}
          {sessions.data?.slice(0, 3).map(item => (
            <button type="button" key={item.id} className="flex w-full min-w-0 items-center gap-3 rounded-md px-1.5 py-2 text-left hover:bg-surface-hover" onClick={() => onOpenChat(item.id)}>
              <span className="max-w-48 truncate font-medium">{item.display_name || t("unnamed")}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{busyStatuses.has(item.status) ? t(`sessionStatus.${item.status}`) : item.preview}</span>
              <time className="shrink-0 text-xs tabular-nums text-muted-foreground">{shortTime(item.updated_at)}</time>
            </button>
          ))}
        </div>
      )}
    </article>
  )
}

function RetryRow({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation("chatConnections")
  return (
    <div role="alert" className="flex flex-wrap items-center gap-2 p-2 text-sm text-negative">
      {t("loadFailed")}<Button variant="outline" size="sm" onClick={onRetry}>{t("retry")}</Button>
    </div>
  )
}

function ConnectionStatus({ status }: { status: ChatConnection["status"] }) {
  const { t } = useTranslation("chatConnections")
  const styles: Record<ChatConnection["status"], string> = {
    connected: "text-positive",
    connecting: "text-muted-foreground",
    error: "text-negative",
    disabled: "text-muted-foreground",
  }
  return (
    <span className={cn("inline-flex shrink-0 items-center gap-1.5 text-xs font-medium", styles[status])}>
      {status === "connecting" ? (
        <Loader2 className="size-2.5 animate-spin" />
      ) : (
        <StatusDot status={status} />
      )}
      <span>{t(`connectionStatus.${status}`)}</span>
    </span>
  )
}

const NEW_CONNECTION = "__new"
const SIDEBAR_MIN = 220
const SIDEBAR_MAX = 480
const SIDEBAR_KEY = "easyssh.chat-connections.sidebar-width"

// Drag or arrow keys resize the session list; the conversation keeps at least 360px.
function useSidebarWidth() {
  const container = useRef<HTMLDivElement>(null)
  const start = useRef<{ x: number; width: number } | null>(null)
  const [width, setWidth] = useState(() => {
    try {
      const saved = Number(localStorage.getItem(SIDEBAR_KEY))
      return saved >= SIDEBAR_MIN && saved <= SIDEBAR_MAX ? saved : 288
    } catch { return 288 }
  })
  const clamp = (value: number) => Math.round(Math.max(SIDEBAR_MIN, Math.min(SIDEBAR_MAX, (container.current?.clientWidth ?? Infinity) - 360, value)))
  const commit = (value: number) => {
    setWidth(value)
    try { localStorage.setItem(SIDEBAR_KEY, String(value)) } catch { /* in-memory width still works */ }
  }
  const handle = {
    onPointerDown: (event: PointerEvent<HTMLDivElement>) => {
      if (event.button !== 0) return
      event.preventDefault()
      event.currentTarget.setPointerCapture(event.pointerId)
      start.current = { x: event.clientX, width }
    },
    onPointerMove: (event: PointerEvent<HTMLDivElement>) => {
      if (start.current) setWidth(clamp(start.current.width + event.clientX - start.current.x))
    },
    onPointerUp: () => {
      if (!start.current) return
      start.current = null
      commit(width)
    },
    onPointerCancel: () => { start.current = null },
    onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => {
      const step = event.key === "ArrowLeft" ? -16 : event.key === "ArrowRight" ? 16 : 0
      if (!step) return
      event.preventDefault()
      commit(clamp(width + step))
    },
  }
  return { container, width, handle }
}

// Feishu reports the application name; Telegram reports the bot's @username.
const botLabel = (connection: ChatConnection) => {
  const name = connection.bot_username?.trim()
  return name ? connection.provider === "feishu" || name.startsWith("@") ? name : "@" + name : ""
}
const botLink = (connection: ChatConnection) => {
  const identity = connection.provider === "feishu"
    ? connection.app_id?.trim()
    : connection.bot_username?.trim().replace(/^@/, "")
  if (!identity) return undefined
  return connection.provider === "feishu"
    ? "https://applink.feishu.cn/client/bot/open?appId=" + encodeURIComponent(identity)
    : "https://t.me/" + encodeURIComponent(identity)
}

// Anyone who messages the bot shows up here; only the owner's click binds them.
function BindRequests({ connection, requests }: { connection: ChatConnection; requests: ChatBindRequest[] }) {
  const { t } = useTranslation("chatConnections")
  const queryClient = useQueryClient()
  const [busy, setBusy] = useState<string | null>(null)
  const { confirm, confirmDialog } = useConfirmDialog()
  const act = async (request: ChatBindRequest, approve: boolean) => {
    if (busy) return
    if (approve && !await confirm({
      title: t("approve"),
      description: t("approveIdentity", {
        name: request.display_name || request.account,
        account: request.account, channel: connection.name,
        scope: t(`modes.${connection.permission_mode}`), count: connection.server_ids.length,
      }),
      confirmText: t("approve"),
    })) return
    setBusy(request.id)
    try {
      await (approve ? chatConnectionsApi.approve : chatConnectionsApi.ignore)(connection.id, request.id)
      if (approve) toast.success(t("approved"))
      await queryClient.invalidateQueries({ queryKey: queryKeys.chatConnections.root })
    } catch (error) { toast.error(getErrorMessage(error, t("actionFailed"))) } finally { setBusy(null) }
  }
  return <section className="space-y-2 rounded-md bg-muted/50 p-3">
    {confirmDialog}
    <h3 className="text-xs font-medium text-caution">{t("requests")} · {requests.length}</h3>
    <p className="text-xs leading-5 text-muted-foreground">{t("requestHint")}</p>
    {requests.map(request => <div key={request.id} className="space-y-2 border-t border-divider py-2">
      <div className="flex items-start gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground">{request.is_group ? <Users className="size-4" /> : initial(request.display_name)}</span>
        <div className="min-w-0 flex-1">
          <p className="flex items-baseline justify-between gap-2"><span className="truncate text-sm font-medium" title={request.display_name}>{request.display_name}</span><time className="shrink-0 text-xs text-muted-foreground">{shortTime(request.updated_at)}</time></p>
          <p className="break-all font-mono text-xs text-muted-foreground" title={request.account}>{request.account}</p>
          {request.message && <p className="mt-1 line-clamp-2 break-words text-xs">{request.message}</p>}
        </div>
      </div>
      <div className="flex gap-2">
        <Button size="sm" className="h-7 flex-1" disabled={busy !== null} onClick={() => void act(request, true)}><Check className="size-3.5" />{t("approve")}</Button>
        <Button size="sm" variant="ghost" className="h-7" disabled={busy !== null} onClick={() => void act(request, false)}><X className="size-3.5" />{t("ignore")}</Button>
      </div>
    </div>)}
  </section>
}

function Invite({ connection }: { connection: ChatConnection }) {
  const { t } = useTranslation("chatConnections")
  const link = botLink(connection)
  return <div className="space-y-3 p-4">
    <p className="text-sm font-medium">{t("inviteTitle")}</p>
    <p className="text-xs text-muted-foreground">{t(`inviteHelp.${connection.provider}`)}</p>
    {link ? <Button size="sm" className="w-full" asChild>
      <a href={link} target="_blank" rel="noreferrer">{t(connection.provider === "feishu" ? "openFeishu" : "openTelegram")}<ExternalLink className="size-3.5" /></a>
    </Button> : <p className="text-xs text-muted-foreground">{t("botAddressUnavailable")}</p>}
    <p className="flex items-center justify-center gap-2 text-xs text-muted-foreground"><span className="size-1.5 rounded-full bg-primary" />{t("waitingRequest")}</p>
  </div>
}

const busyStatuses = new Set(["running", "waiting_confirmation"])
const initial = (name: string) => (name.trim()[0] ?? "?").toUpperCase()
const sameDay = (a: Date, b: Date) => a.toDateString() === b.toDateString()
const shortTime = (value: string) => {
  const date = new Date(value)
  return sameDay(date, new Date()) ? date.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : date.toLocaleDateString([], { month: "numeric", day: "numeric" })
}

function StatusDot({ status }: { status: ChatConnection["status"] }) {
  return <span className={cn("size-2 shrink-0 rounded-full", status === "connected" ? "bg-positive" : status === "error" ? "bg-negative" : "bg-muted-foreground/40")} />
}


function ChatTranscript({ connection, session, onBack }: { connection: ChatConnection; session: ChatSession; onBack: () => void }) {
  const { t } = useTranslation("chatConnections")
  const viewport = useRef<HTMLDivElement>(null)
  const [following, setFollowing] = useState(true)
  const transcript = useQuery({ queryKey: queryKeys.chatConnections.transcript(connection.id, session.id), queryFn: () => chatConnectionsApi.transcript(connection.id, session.id), refetchInterval: busyStatuses.has(session.status) ? 3000 : 15000 })
  const messages = transcript.data ?? []
  const pill = (content: ReactNode) => <p className="mx-auto my-1 text-center text-xs text-muted-foreground">{content}</p>
  useEffect(() => {
    const el = viewport.current
    if (el && following) el.scrollTop = el.scrollHeight
  }, [following, transcript.data])

  return <section className="relative flex min-w-0 flex-1 flex-col">
    <header className="flex items-center gap-3 border-b border-divider px-4 py-2.5">
      <Button variant="ghost" size="icon-sm" className="-ml-2 @2xl/chat:hidden" aria-label={t("back")} onClick={onBack}><ArrowLeft className="size-4" /></Button>
      <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-sm font-medium text-muted-foreground">{initial(session.display_name)}</span>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium">{session.display_name || t("unnamed")}</p>
        <p className="truncate text-xs text-muted-foreground">{botLabel(connection)}{busyStatuses.has(session.status) ? ` · ${t(`sessionStatus.${session.status}`)}` : ""}</p>
      </div>
      <Button size="sm" variant="ghost" asChild><Link to={`/dashboard/ai-assistant?session=${encodeURIComponent(session.id)}`}>{t("openSession")}<ExternalLink className="size-3" /></Link></Button>
    </header>
    <ListScroll ref={viewport} className="flex-1" contentClassName="px-4 py-3" onScroll={event => {
      const el = event.currentTarget
      setFollowing(el.scrollHeight - el.clientHeight - el.scrollTop < 24)
    }}>
      <div className="mx-auto flex max-w-[var(--reading-width)] flex-col gap-3">
        {pill(t("transcriptHint"))}
        {transcript.isPending && <PageLoading className="min-h-0 py-10" />}
        {transcript.isError && <RetryRow onRetry={() => void transcript.refetch()} />}
        {messages.map((message, index) => {
          const at = new Date(message.created_at)
          const user = message.from === "user"
          return <Fragment key={message.id}>
            {(index === 0 || !sameDay(at, new Date(messages[index - 1].created_at))) && pill(at.toLocaleDateString([], { month: "long", day: "numeric" }))}
            <div className={cn("flex", user ? "justify-end" : "justify-start")}>
              <div className="max-w-[min(85%,34rem)]">
                <div className={cn("text-sm leading-6", user ? "rounded-lg bg-muted px-3 py-2" : "py-1")}>
                  <p className="whitespace-pre-wrap [overflow-wrap:anywhere]">{message.text}<time className="float-right ml-3 mt-1.5 text-xs leading-none tabular-nums text-muted-foreground">{at.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</time></p>
                  {message.buttons.length > 0 && (
                    <p className="mt-1 break-words text-xs text-muted-foreground">
                      {t("transcriptButtons", { labels: message.buttons.join(" · ") })}
                    </p>
                  )}
                </div>
              </div>
            </div>
          </Fragment>
        })}
      </div>
    </ListScroll>
    {!following && <Button size="sm" variant="outline" className="absolute bottom-3 left-1/2 -translate-x-1/2 bg-background shadow-sm"
      onClick={() => setFollowing(true)}><ArrowDown />{t("latest")}</Button>}
  </section>
}

function ConnectionDetail({ id, onEdit, onDeleted }: { id: string; onEdit: (connection: ChatConnection) => void; onDeleted: () => void }) {
  const { t } = useTranslation("chatConnections")
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [busy, setBusy] = useState(false)
  const detail = useQuery({ queryKey: queryKeys.chatConnections.detail(id), queryFn: () => chatConnectionsApi.detail(id), refetchInterval: 5000 })
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return
    setBusy(true)
    try { await action(); await queryClient.invalidateQueries({ queryKey: queryKeys.chatConnections.root }) }
    catch (error) { toast.error(getErrorMessage(error, t("actionFailed"))) }
    finally { setBusy(false) }
  }
  if (detail.isPending) return <PageLoading className="min-h-0 py-10" />
  if (detail.isError) return <div role="alert" className="rounded-lg border p-4 text-sm text-destructive">{t("loadFailed")}<Button variant="outline" size="sm" onClick={() => void detail.refetch()}>{t("retry")}</Button></div>
  const { connection, bindings } = detail.data
  return <div className="min-w-0 space-y-4">
    <section className="space-y-3 pb-2">
      <div className="flex flex-wrap items-center gap-2">
        <label className="mr-auto flex items-center gap-2 text-sm font-medium"><Switch checked={connection.enabled} disabled={busy} onCheckedChange={enabled => void run(() => chatConnectionsApi.setEnabled(id, enabled))} />{t("enabled")}</label>
        <Button size="sm" variant="outline" disabled={busy} onClick={() => onEdit(connection)}><Settings2 className="size-3.5" />{t("edit")}</Button>
        <Button size="sm" variant="ghost" className="text-destructive hover:bg-destructive/10 hover:text-destructive" disabled={busy} onClick={() => void run(async () => { if (await confirm({ description: t("deleteConfirm"), variant: "destructive" })) { await chatConnectionsApi.remove(id); onDeleted() } })}><Trash2 className="size-3.5" />{t("delete")}</Button>
      </div>
      {connection.last_error && <p role="alert" className="rounded-md bg-destructive/[0.06] px-3 py-2 text-xs text-destructive [overflow-wrap:anywhere]">{connection.last_error}</p>}
    </section>
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-semibold">{t("bindings")}</h3>
        <span className="text-xs tabular-nums text-muted-foreground">{bindings.length}</span>
      </div>
      {bindings.length === 0 && <p className="text-xs text-muted-foreground">{t("noBindings")}</p>}
      <div className="divide-y divide-divider">
        {bindings.map(binding => <div key={binding.id} className="flex flex-col gap-2.5 py-3 first:pt-1 last:pb-0 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
          <div className="min-w-0 [overflow-wrap:anywhere]"><p className="text-sm font-medium">{binding.display_name || binding.user_id}</p><p className="text-xs text-muted-foreground">ID: {binding.external_user_id || binding.user_id} · {binding.revoked_at ? t("revoked") : t("bound")}</p></div>
          <div className="flex flex-wrap gap-1.5">
            {binding.current_session_id && <Button size="sm" variant="ghost" className="h-7 text-xs" asChild><Link to={`/dashboard/ai-assistant?session=${encodeURIComponent(binding.current_session_id)}`}>{t("openSession")}<ExternalLink className="size-3" /></Link></Button>}
            {!binding.revoked_at && <Button size="sm" variant="outline" className="h-7 text-xs" disabled={busy} onClick={() => void run(async () => { if (await confirm({ description: t("revokeConfirm"), variant: "destructive" })) await chatConnectionsApi.revoke(id, binding.id) })}>{t("revoke")}</Button>}
          </div>
        </div>)}
      </div>
    </section>
    {confirmDialog}
  </div>
}
