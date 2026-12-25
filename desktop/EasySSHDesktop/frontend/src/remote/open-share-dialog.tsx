import { useConfirmDialog } from "@easyssh/app/hooks/use-confirm-dialog"
import { useCallback, useEffect, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@easyssh/app/components/ui/button"
import { Input } from "@easyssh/app/components/ui/input"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogHint,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import * as Remote from "../../bindings/github.com/easyssh/easyssh-desktop/internal/app/desktopremoteworkspaceservice"
import type {
  DesktopRemoteWorkspace,
  DesktopIncomingLaunch,
  DesktopHandoffPending,
} from "../../bindings/github.com/easyssh/easyssh-desktop/internal/app/models"

export function OpenShareDialog({ open, onOpenChange: setOpen }: {
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("sharing")
  const { confirm, confirmDialog } = useConfirmDialog()
  const [link, setLink] = useState("")
  const [recent, setRecent] = useState<DesktopRemoteWorkspace[]>([])
  const [launches, setLaunches] = useState<DesktopIncomingLaunch[]>([])
  const [handoffs, setHandoffs] = useState<DesktopHandoffPending[]>([])
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [loaded, setLoaded] = useState(false)
  const [loadFailed, setLoadFailed] = useState(false)
  const request = useRef(0)
  const lastInbox = useRef("")
  const refresh = useCallback(async () => {
    const current = ++request.current
    try {
      const [recent, incoming, pending] = await Promise.all([
        Remote.List(), Remote.PendingLaunches(), Remote.PendingHandoffs(),
      ])
      if (current !== request.current) return
      setRecent(recent)
      setLaunches(incoming)
      setHandoffs(pending)
      setLoaded(true)
      setLoadFailed(false)
      // An explicitly closed inbox should not steal focus again on each poll.
      const inbox = [...incoming, ...pending].map(item => item.id).sort().join(",")
      if (inbox && inbox !== lastInbox.current) setOpen(true)
      lastInbox.current = inbox
    } catch {
      if (current === request.current) setLoadFailed(true)
    }
  }, [setOpen])
  useEffect(() => {
    const receive = () => { if (document.visibilityState === "visible") void refresh() }
    receive()
    window.addEventListener("focus", receive)
    const timer = setInterval(receive, 5000)
    return () => {
      request.current++
      window.removeEventListener("focus", receive)
      clearInterval(timer)
    }
  }, [refresh, open])
  const act = async (fn: () => Promise<void>) => {
    if (busy) return
    setBusy(true)
    setError("")
    try {
      await fn()
      await refresh()
    } catch {
      setError(t("openShareFailed"))
    } finally {
      setBusy(false)
    }
  }
  return (
    <>
      <Dialog
        open={open}
        onOpenChange={(value) => {
          if (busy) return
          setOpen(value)
          if (!value) { setLink(""); setError("") }
        }}
      >
        <DialogContent showCloseButton={!busy} dismissOnEscape={!busy} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-xl [--wails-draggable:no-drag]`}>
          <FormDialogHeader title={t("openSharedLink")} description={t("desktopScopeHint")} />
          <FormDialogBody disabled={busy} contentClassName="px-6 py-5">
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {error}
            </p>
          )}
          <form
            className="flex gap-2"
            onSubmit={(e) => {
              e.preventDefault()
              const raw = link.trim()
              if (!raw || busy) return
              void act(async () => {
                await Remote.OpenShare(raw)
                setLink("")
              })
            }}
          >
            <Input
              required
              disabled={busy}
              autoComplete="off"
              type="password"
              placeholder={t("shareLink")}
              aria-label={t("shareLink")}
              value={link}
              onChange={(e) => { setLink(e.target.value); setError("") }}
            />
            <Button disabled={busy || !link.trim()} type="submit">
              {t("open")}
            </Button>
          </form>
          {loadFailed && (
            <div className="flex flex-wrap items-center justify-between gap-2 text-sm text-negative" role="alert">
              {t("inboxFailed")}
              <Button variant="outline" size="sm" disabled={busy} onClick={() => void refresh()}>{t("refresh")}</Button>
            </div>
          )}
          {launches.map((item) => (
            <div key={item.id} className="space-y-2 rounded-lg bg-muted/50 p-3">
              <p className="break-all text-sm">
                {t("incomingFrom", { origin: item.origin })}
              </p>
              <div className="flex gap-2">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await Remote.BeginHandoff(item.origin, item.handoff_id)
                      await Remote.DismissLaunch(item.id)
                    })
                  }
                >
                  {t("receive")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await Remote.DismissLaunch(item.id)
                    })
                  }
                >
                  {t("dismiss")}
                </Button>
              </div>
            </div>
          ))}
          {handoffs.map((item) => (
            <div key={item.id} className="space-y-2 rounded-lg bg-muted/50 p-3">
              <p className="break-all text-sm">{item.origin}</p>
              <div className="flex items-center gap-1">
                <span className="font-mono text-xl tracking-widest">{item.confirmation}</span>
                <FormDialogHint ariaLabel={t("claimHint")}>{t("claimHint")}</FormDialogHint>
              </div>
              <div className="flex gap-2">
                <Button
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await Remote.ClaimHandoff(item.id)
                    })
                  }
                >
                  {t("claim")}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await Remote.CancelHandoff(item.id)
                    })
                  }
                >
                  {t("cancel")}
                </Button>
              </div>
            </div>
          ))}
          <h3 className="text-sm font-medium">{t("recentShares")}</h3>
          {!loadFailed && !recent.length && <p role="status" className="text-sm text-muted-foreground">{t(loaded ? "recentEmpty" : "common:loading")}</p>}
          <div className="divide-y">
            {recent.map((item) => (
              <div
                key={item.id}
                className="flex items-center gap-2 py-2 text-sm"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate font-medium" title={item.name}>{item.name}</p>
                  <p className="truncate text-xs text-muted-foreground" title={item.origin}>
                    {item.origin}
                  </p>
                </div>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={t("openResource", { name: item.name })}
                  disabled={busy}
                  onClick={() =>
                    void act(async () => {
                      await Remote.OpenRecent(item.id)
                    })
                  }
                >
                  {t("open")}
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    void act(async () => {
                      if (!await confirm({ description: t("forgetConfirm"), variant: "destructive" })) return
                      await Remote.Forget(item.id)
                    })
                  }}
                >
                  {t("forget")}
                </Button>
              </div>
            ))}
          </div>
          </FormDialogBody>
        </DialogContent>
      </Dialog>
      {confirmDialog}
    </>
  )
}
