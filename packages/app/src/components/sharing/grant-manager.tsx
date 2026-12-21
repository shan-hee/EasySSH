import { ListScroll } from "@/components/ui/scroll-area"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { GrantResourcesEditor } from "./grant-resources-editor"
import { useCallback, useEffect, useId, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Copy, Share2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Checkbox } from "@/components/ui/checkbox"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import {
  grantsApi,
  reviewGrantTarget,
  type Grant,
  type GrantDetail,
  type GrantInput,
} from "@/lib/api/grants"
import { formatHostPort } from "@/lib/server-utils"
import { readCatalog } from "@/lib/paged-catalog"
import { writeClipboardText } from "@/lib/clipboard"
import { serversApi } from "@/lib/api/servers"
import type { Server } from "@/lib/server-types"
import { scriptsApi } from "@/lib/api/scripts"
import type { Script } from "@/lib/script-types"
import { toast } from "@/components/ui/sonner"
import { cn } from "@/lib/utils"

const fresh = (server?: Server): GrantInput => ({
  name: server?.name || "",
  default_content: "terminal",
  max_sessions: 3,
  max_connections: 4,
  resources: server
    ? [
        {
          server_id: server.id,
          actions: ["terminal.connect"],
          allow_interactive: false,
        },
      ]
    : [],
})

export function GrantManager({
  server,
  compact = false,
  grantId,
  triggerClassName,
}: {
  server?: Server
  compact?: boolean
  grantId?: string
  triggerClassName?: string
}) {
  const { t } = useTranslation("sharing")
  const [open, setOpen] = useState(false)
  const [reviewServer, setReviewServer] = useState("")
  useEffect(() => {
    if (server || grantId) return
    const review = (event: Event) => {
      setReviewServer(
        (event as CustomEvent<{ serverId?: string }>).detail?.serverId ?? "",
      )
      setOpen(true)
    }
    window.addEventListener("easyssh:review-sharing", review)
    return () => window.removeEventListener("easyssh:review-sharing", review)
  }, [server, grantId])
  return (
    <>
      <Button
        variant={compact ? "ghost" : "outline"}
        size={compact ? "icon-sm" : "icon"}
        className={cn(
          compact &&
            "h-8 w-8 p-0 hover:bg-transparent hover:text-foreground dark:hover:bg-transparent",
          triggerClassName,
        )}
        title={t("share")}
        aria-label={t("share")}
        onClick={() => { setReviewServer(""); setOpen(true) }}
      >
        <Share2 className="h-4 w-4" />
      </Button>
      <GrantManagerDialog open={open} onOpenChange={setOpen} server={server} grantId={grantId} reviewServer={reviewServer} />
    </>
  )
}

/** The row menu outlives its items, so open the same dialog outside the menu. */
export function GrantManagerDialog({ open, onOpenChange, server, grantId, reviewServer, restoreFocus }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  server?: Server
  grantId?: string
  reviewServer?: string
  restoreFocus?: () => void
}) {
  const { t } = useTranslation("sharing")
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
      <DialogContent
        showCloseButton={!busy}
        className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden p-0 sm:max-w-[var(--reading-width)]"
        onCloseAutoFocus={restoreFocus ? event => {
          event.preventDefault()
          restoreFocus()
        } : undefined}
      >
        <DialogHeader className="shrink-0 border-b border-divider px-6 py-4">
          <DialogTitle>{t("manage")}</DialogTitle>
        </DialogHeader>
        {open && (
          <GrantManagerContent
            busy={busy}
            setBusy={setBusy}
            initialServer={server}
            initialGrantId={grantId}
            reviewServer={reviewServer}
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function GrantManagerContent({
  busy,
  setBusy,
  initialServer,
  initialGrantId,
  reviewServer,
}: {
  busy: boolean
  setBusy: (value: boolean) => void
  initialServer?: Server
  initialGrantId?: string
  reviewServer?: string
}) {
  const { t } = useTranslation("sharing")
  const { confirm, confirmDialog } = useConfirmDialog()
  const formId = useId()
  const [items, setItems] = useState<Grant[]>([])
  const [offset, setOffset] = useState(0)
  const [total, setTotal] = useState(0)
  const [servers, setServers] = useState<Server[]>([])
  const [scripts, setScripts] = useState<Script[]>([])
  const [catalogReady, setCatalogReady] = useState(false)
  const [catalogRequest, setCatalogRequest] = useState(0)
  const [detail, setDetail] = useState<GrantDetail | null>(null)
  const [form, setForm] = useState<GrantInput | null>(() =>
    initialServer ? fresh(initialServer) : null,
  )
  const [link, setLink] = useState("")
  const [linkVisible, setLinkVisible] = useState(false)
  const [listLoading, setListLoading] = useState(true)
  const [listError, setListError] = useState("")
  const [catalogError, setCatalogError] = useState("")
  const [listRevision, setListRevision] = useState(0)
  const lock = useRef(false)
  const editing = Boolean(form)
  const loadList = useCallback(async () => {
    if (!reviewServer) return grantsApi.list(offset)
    const matched: Grant[] = []
    for (let start = 0; ; start += 30) {
      const page = await grantsApi.list(start)
      const details = await Promise.all(
        page.items
          .filter((g) => !g.revoked_at)
          .map((g) => grantsApi.detail(g.id)),
      )
      matched.push(
        ...details
          .filter((d) => d.resources.some((r) => r.id === reviewServer))
          .map((d) => d.grant),
      )
      if (start + page.items.length >= page.total || !page.items.length) break
    }
    return { items: matched.slice(offset, offset + 30), total: matched.length }
  }, [offset, reviewServer])
  const refresh = () => setListRevision(current => current + 1)
  useEffect(() => {
    if (editing) return
    let active = true
    setListLoading(true)
    setListError("")
    void loadList()
      .then(result => {
        if (!active) return
        if (!result.items.length && offset > 0 && offset >= result.total) {
          setOffset(Math.max(0, offset - 30))
          return
        }
        setItems(result.items)
        setTotal(result.total)
      })
      .catch(error => { if (active) setListError(error instanceof Error ? error.message : String(error)) })
      .finally(() => { if (active) setListLoading(false) })
    return () => { active = false }
  }, [editing, listRevision, loadList, offset])

  useEffect(() => {
    if (!editing) return
    const controller = new AbortController()
    setCatalogReady(false)
    setCatalogError("")
    void Promise.all([
      readCatalog(page => serversApi.list({ page, limit: 100 }), controller.signal),
      readCatalog(page => scriptsApi.list({ page, limit: 100 }), controller.signal),
    ]).then(([all, allScripts]) => {
      if (controller.signal.aborted) return
      setServers(all)
      setScripts(allScripts)
      setCatalogReady(true)
    }).catch(error => {
      if (!controller.signal.aborted) setCatalogError(error instanceof Error ? error.message : String(error))
    })
    return () => controller.abort()
  }, [catalogRequest, editing])
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return
    lock.current = true
    setBusy(true)
    try {
      await fn()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : String(e))
    } finally {
      lock.current = false
      setBusy(false)
    }
  }, [setBusy])
  const inspect = useCallback((id: string) =>
    run(async () => {
      setDetail(await grantsApi.detail(id))
      setForm(null)
      setLink("")
    }), [run])
  const edit = () => {
    if (!detail) return
    const g = detail.grant
    setForm({
      name: g.name,
      default_content: g.default_content as GrantInput["default_content"],
      expires_at: g.expires_at,
      long_lived: !g.expires_at,
      max_sessions: g.max_sessions,
      max_connections: g.max_connections,
      upload_limit: g.upload_limit,
      download_limit: g.download_limit,
      ai_request_limit: g.ai_request_limit,
      resources: detail.resources.map((r) => ({
        server_id: r.id,
        actions: r.actions,
        scripts: detail.scripts
          .filter((s) => s.server_id === r.id)
          .map(({ script_id, version, parameters }) => ({
            script_id,
            version,
            parameters,
          })),
      })),
    })
  }
  useEffect(() => {
    if (initialGrantId) void inspect(initialGrantId)
  }, [initialGrantId, inspect])
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <ListScroll className="flex-1" contentClassName="space-y-5 px-4 py-5 sm:px-6">
        {reviewServer && (
          <p className="text-xs text-muted-foreground">{t("affectedHint")}</p>
        )}
        {(form || link) && <p className="text-xs leading-5 text-muted-foreground">{t("originHint")}</p>}
        {link && (
          <div className="space-y-2 rounded-lg border p-3">
            <p className="text-sm">{t("linkOnce")}</p>
            <div className="flex items-center gap-2">
              <Input className="min-w-0 flex-1 font-mono" readOnly autoComplete="off" value={linkVisible ? link : "••••••••••••••••"} aria-label={t("shareLink")} />
              <Button type="button" variant="ghost" size="sm" aria-pressed={linkVisible} onClick={() => setLinkVisible(!linkVisible)}>{t(linkVisible ? "hideLink" : "showLink")}</Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                title={t("copy")}
                aria-label={t("copy")}
                onClick={() =>
                  void writeClipboardText(link)
                    .then(() => toast.success(t("copied")))
                    .catch(() => toast.error(t("copyFailed")))
                }
              >
                <Copy aria-hidden="true" />
              </Button>
            </div>
            <Button asChild>
              <a href={link} target="_blank" rel="noopener noreferrer">
                {t("openLink")}
              </a>
            </Button>
          </div>
        )}
        {!form && (
          <div className="flex flex-wrap gap-2">
            {detail && (
              <Button
                variant="outline"
                disabled={busy}
                onClick={() => {
                  setDetail(null)
                  setLink("")
                }}
              >
                {t("backToShares")}
              </Button>
            )}
            <Button
              disabled={busy}
              onClick={() => {
                setDetail(null)
                setForm(fresh(initialServer))
                setLink("")
              }}
            >
              {t("create")}
            </Button>
            <Button
              variant="outline"
              disabled={busy}
              onClick={() => {
                refresh()
                if (detail) void run(async () => setDetail(await grantsApi.detail(detail.grant.id)))
              }}
            >
              {t("refresh")}
            </Button>
          </div>
        )}
        {!form && !detail && (
          <div className="divide-y divide-divider" aria-busy={listLoading}>
            {listLoading && <p role="status" className="py-5 text-sm text-muted-foreground">{t("opening")}</p>}
            {listError && <p role="alert" className="break-words py-3 text-sm text-negative">{listError}</p>}
            {!listLoading && !listError && items.map((g) => (
              <button
                key={g.id}
                disabled={busy}
                className="flex min-h-12 w-full flex-wrap items-center justify-between gap-2 py-2 text-left text-sm hover:bg-surface-hover"
                onClick={() => void inspect(g.id)}
              >
                <span className="min-w-0 break-all font-medium">{g.name}</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  {g.revoked_at
                    ? t("revoked")
                    : g.expires_at
                      ? new Date(g.expires_at).toLocaleString()
                      : t("longLived")}
                </span>
              </button>
            ))}
            {!listLoading && !listError && items.length === 0 && (
              <p className="text-sm text-muted-foreground">{t("empty")}</p>
            )}
            {total > 30 && <div className="flex items-center justify-end gap-2 py-2">
              <span className="mr-auto text-xs tabular-nums text-muted-foreground">{offset + 1}–{offset + items.length} / {total}</span>
              <Button
                variant="ghost"
                disabled={offset === 0 || busy || listLoading}
                onClick={() => setOffset(Math.max(0, offset - 30))}
              >
                {t("previous")}
              </Button>
              <Button
                variant="ghost"
                disabled={offset + items.length >= total || busy || listLoading}
                onClick={() => setOffset(offset + 30)}
              >
                {t("next")}
              </Button>
            </div>}
          </div>
        )}
        {detail && !form && (
          <section className="space-y-3 border-t pt-5">
            <h3 className="break-all text-base font-semibold">{detail.grant.name}</h3>
            <p className="text-sm">
              {t("usage", {
                upload: detail.grant.uploaded_bytes,
                download: detail.grant.downloaded_bytes,
                ai: detail.grant.ai_requests,
              })}
            </p>
            {detail.resources.map((r) => (
              <div key={r.id} className="space-y-1 break-all border-t pt-3 text-sm">
                <div>
                  {r.name} · {r.username}@{formatHostPort(r.host, r.port)}
                </div>
                <div className="text-muted-foreground">
                  {r.actions.map((a) => t(`actions.${a}`)).join(" · ")}
                </div>
                {r.paused && (
                  <div className="mt-2 flex flex-wrap items-center gap-2 text-caution">
                    <span>{t("paused")}</span>
                    <Button
                      size="sm"
                      disabled={busy || !!detail.grant.revoked_at}
                      onClick={() =>
                        void run(async () => {
                          const current = await reviewGrantTarget(r)
                          if (!await confirm({ description: t("confirmResource", { identity: current.summary }) })) return
                          await grantsApi.confirm(
                            detail.grant.id,
                            r.id,
                            current.revision,
                          )
                          setDetail(await grantsApi.detail(detail.grant.id))
                        })
                      }
                    >
                      {t("confirm")}
                    </Button>
                  </div>
                )}
              </div>
            ))}
            {!detail.grant.revoked_at && (
              <div className="flex flex-wrap gap-2">
                <Button disabled={busy} onClick={edit}>
                  {t("edit")}
                </Button>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      if (!await confirm({ description: t("rotateConfirm"), variant: "destructive" })) return
                      const r = await grantsApi.rotate(detail.grant.id)
                      setLinkVisible(false)
                      setLink(new URL(r.link, window.location.origin).href)
                      setDetail(await grantsApi.detail(r.grant.id))
                      refresh()
                    })
                  }}
                >
                  {t("rotate")}
                </Button>
                <Button
                  variant="destructive"
                  disabled={busy}
                  onClick={() => {
                    void run(async () => {
                      if (!await confirm({ description: t("revokeConfirm"), variant: "destructive" })) return
                      await grantsApi.revoke(detail.grant.id)
                      setDetail(await grantsApi.detail(detail.grant.id))
                      setLink("")
                      refresh()
                    })
                  }}
                >
                  {t("revoke")}
                </Button>
              </div>
            )}
            <h4 className="text-sm font-medium">{t("sessions")}</h4>
            {detail.sessions.map((s) => (
              <div
                className="flex items-center justify-between gap-2 text-sm"
                key={s.id}
              >
                <span>
                  {s.client_kind} · {new Date(s.last_seen_at).toLocaleString()}{" "}
                  ·{" "}
                  {s.revoked_at
                    ? t("revoked")
                    : t("expires", {
                        date: new Date(s.expires_at).toLocaleString(),
                      })}
                </span>
                {!s.revoked_at && (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() =>
                      void run(async () => {
                        if (!await confirm({ title: t("endSession"), description: t("endSessionConfirm", { name: s.client_kind }), variant: "destructive" })) return
                        await grantsApi.endSession(s.id)
                        setDetail(await grantsApi.detail(detail.grant.id))
                      })
                    }
                  >
                    {t("endSession")}
                  </Button>
                )}
              </div>
            ))}
          </section>
        )}
        {form && (
          <form
            id={formId}
            className="space-y-5"
            aria-busy={busy}
            inert={busy}
            onSubmit={(e) => {
              e.preventDefault()
              if (!catalogReady || !form.name.trim() || !form.resources.length) return
              void run(async () => {
                const missingInteractive = form.resources.find(
                  (r) => r.allow_interactive === undefined,
                )
                if (missingInteractive)
                  throw new Error(
                    t("interactiveRequired", {
                      name:
                        servers.find(
                          (s) => s.id === missingInteractive.server_id,
                        )?.name || missingInteractive.server_id,
                    }),
                  )
                if (
                  form.resources.some(
                    (r) =>
                      !r.actions.includes(
                        (
                          {
                            terminal: "terminal.connect",
                            files: "files.list",
                            monitor: "monitor.read",
                            docker: "docker.read",
                            vnc: "vnc.connect",
                            rdp: "rdp.connect",
                          } as const
                        )[form.default_content ?? "terminal"],
                      ),
                  )
                )
                  throw new Error(t("landingRequired"))
                if (
                  form.resources.some((r) => r.actions.includes("ai.use")) &&
                  form.ai_request_limit == null
                )
                  throw new Error(t("aiQuotaRequired"))
                if (detail) {
                  if (!await confirm({ description: t("editConfirm") })) return
                  await grantsApi.update(
                    detail.grant.id,
                    detail.grant.version,
                    form,
                  )
                  setForm(null)
                  setDetail(null)
                  setDetail(await grantsApi.detail(detail.grant.id))
                } else {
                  const r = await grantsApi.create(form)
                  setForm(null)
                  setLinkVisible(false)
                  setLink(new URL(r.link, window.location.origin).href)
                  setDetail(await grantsApi.detail(r.grant.id))
                }
                refresh()
              })
            }}
          >
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                {t("name")}
                <Input
                  required
                  maxLength={100}
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                />
              </label>
              <div className="space-y-1 text-sm">
                <label htmlFor={`${formId}-landing`}>{t("landing")}</label>
                <Select
                  value={form.default_content}
                  onValueChange={(value) =>
                    setForm({
                      ...form,
                      default_content: value as GrantInput["default_content"],
                    })
                  }
                >
                  <SelectTrigger id={`${formId}-landing`} className="w-full">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {["terminal", "files", "monitor", "docker", "vnc", "rdp"].map((v) => (
                      <SelectItem key={v} value={v}>
                        {t(v)}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>
            <label className="flex w-fit items-center gap-2 text-sm">
              <Checkbox
                checked={!!form.long_lived}
                onCheckedChange={(checked) =>
                  setForm({
                    ...form,
                    long_lived: checked === true,
                    expires_at: null,
                  })
                }
              />{" "}
              {t("longLived")}
            </label>
            {!form.long_lived && (
              <label className="block text-sm">
                {t("expiryHint")}
                <Input
                  type="datetime-local"
                  className="dark:[color-scheme:dark]"
                  value={
                    form.expires_at
                      ? (() => {
                          const d = new Date(form.expires_at)
                          return new Date(
                            d.getTime() - d.getTimezoneOffset() * 60000,
                          )
                            .toISOString()
                            .slice(0, 16)
                        })()
                      : ""
                  }
                  onChange={(e) =>
                    setForm({
                      ...form,
                      expires_at: e.target.value
                        ? new Date(e.target.value).toISOString()
                        : null,
                    })
                  }
                />
              </label>
            )}
            {catalogError && (
              <div role="alert" className="space-y-2">
                <p className="break-words text-sm text-negative">{catalogError}</p>
                <Button type="button" variant="outline" size="sm" onClick={() => setCatalogRequest(value => value + 1)}>{t("refresh")}</Button>
              </div>
            )}
            <GrantResourcesEditor
              servers={servers}
              scripts={scripts}
              value={form.resources}
              defaultContent={form.default_content}
              disabled={!catalogReady || busy}
              loading={!catalogReady && !catalogError}
              onChange={(resources) => setForm({ ...form, resources })}
            />
            <details className="border-t pt-4">
              <summary className="cursor-pointer text-sm">
                {t("limits")}
              </summary>
              <div className="mt-3 grid gap-3 sm:grid-cols-2">
                {(
                  [
                    "max_sessions",
                    "max_connections",
                    "upload_limit",
                    "download_limit",
                    "ai_request_limit",
                  ] as const
                ).map((k) => (
                  <label key={k} className="text-sm">
                    {t(k)}
                    <Input
                      type="number"
                      min={k.startsWith("max_") ? 1 : 0}
                      max={k.startsWith("max_") ? 100 : Number.MAX_SAFE_INTEGER}
                      step={1}
                      value={form[k] ?? ""}
                      onChange={(e) =>
                        setForm({
                          ...form,
                          [k]:
                            e.target.value === ""
                              ? undefined
                              : Number(e.target.value),
                        })
                      }
                    />
                  </label>
                ))}
              </div>
            </details>
          </form>
        )}
      </ListScroll>
      {form && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t px-5 py-3">
          <span className="text-xs text-muted-foreground">
            {t("selectedResourceCount", { count: form.resources.length })}
          </span>
          <div className="flex gap-2">
            <Button
              type="submit"
              form={formId}
              disabled={busy || !catalogReady || !form.name.trim() || !form.resources.length}
            >
              {busy ? t("saving") : t("save")}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => setForm(null)}
            >
              {t("cancel")}
            </Button>
          </div>
        </div>
      )}
      {confirmDialog}
    </div>
  )
}
