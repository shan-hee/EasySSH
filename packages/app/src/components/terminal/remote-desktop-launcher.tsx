import { ListScroll } from "@/components/ui/scroll-area"
import { useEffect, useId, useState } from "react"
import { ArrowLeft, ChevronRight } from "lucide-react"
import { useTranslation } from "react-i18next"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import type { ServerConnectionConfigsApi } from "@/components/servers/server-connection-configs"
import type { components } from "@/generated/openapi"
import { apiFetch } from "@/lib/api-client"
import { readCatalog } from "@/lib/paged-catalog"
import type { Server } from "@/lib/server-types"
import { getServerShortName } from "@/lib/server-utils"

type Config = components["schemas"]["RDPConfig"] | components["schemas"]["VNCConfig"]

// Web owner only. Shared workspaces use the capabilities of the granted resource.
export default function RemoteDesktopLauncher({ protocol, serverApi, onConnect, onOpenChange }: {
  protocol: "vnc" | "rdp"
  serverApi: ServerConnectionConfigsApi
  onConnect: (server: Server) => boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useTranslation("terminal")
  const { t: servers } = useTranslation("servers")
  const { confirm, confirmDialog } = useConfirmDialog()
  const id = useId()
  const [search, setSearch] = useState("")
  const [hosts, setHosts] = useState<Server[]>([])
  const [selected, setSelected] = useState<Server | null>(null)
  const [configured, setConfigured] = useState<boolean | null>(null)
  const [config, setConfig] = useState<Config | null>(null)
  const [saved, setSaved] = useState<Config | null>(null)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [revision, retry] = useState(0)
  const [busy, setBusy] = useState(false)
  const [feedback, setFeedback] = useState<"saved" | "failed" | "unavailable" | null>(null)
  const dirty = JSON.stringify(config) !== JSON.stringify(saved)
  const valid = config && Number.isInteger(config.port) && config.port > 0 && config.port <= 65535

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        if (selected) {
          const value = await apiFetch<Config>(`/${protocol}/${selected.id}/config`, { signal })
          if (signal.aborted) return
          if (value.server_id !== selected.id || ("security" in value) !== (protocol === "rdp")) throw new Error("Unexpected desktop configuration")
          setSaved(value)
          setConfig(value)
        } else {
          const items = await readCatalog(page => serverApi.list({ page, limit: 100, search: search.trim() || undefined }), signal)
          if (!signal.aborted) setHosts(items)
        }
      } catch {
        if (!signal.aborted) setLoadFailed(true)
      } finally {
        if (!signal.aborted) setLoading(false)
      }
    }
    setLoading(true)
    setLoadFailed(false)
    const timer = window.setTimeout(() => void load(), !selected && search.trim() ? 180 : 0)
    return () => { controller.abort(); window.clearTimeout(timer) }
  }, [protocol, revision, search, selected, serverApi])

  const [gatewayAttempt, retryGateway] = useState(0)
  const [gatewayFailed, setGatewayFailed] = useState(false)
  useEffect(() => {
    if (protocol !== "rdp") return
    const controller = new AbortController()
    const { signal } = controller
    setGatewayFailed(false)
    void apiFetch<{ configured: boolean }>("/rdp/status", { signal })
      .then(value => { if (!signal.aborted) setConfigured(value.configured) })
      .catch(() => { if (!signal.aborted) setGatewayFailed(true) })
    return () => controller.abort()
  }, [protocol, gatewayAttempt])

  async function leave(close: boolean) {
    if (busy || (dirty && !await confirm({
      title: servers("discardDraft"), description: t("desktopDiscard"), confirmText: servers("discard"), variant: "destructive",
    }))) return
    if (close) onOpenChange(false)
    else {
      setFeedback(null)
      setConfig(null)
      setSaved(null)
      setSelected(null)
    }
  }

  async function save() {
    if (busy || !selected || !config || !valid || !dirty) return
    if (!await confirm({
      title: t("desktopSaveTitle", { name: getServerShortName(selected) }),
      description: t(`${protocol}ConfigRevision`), confirmText: t(`${protocol}Save`), variant: "destructive",
    })) return
    setBusy(true)
    setFeedback(null)
    try {
      await apiFetch(`/${protocol}/${selected.id}/config`, { method: "PUT", body: config })
      setSaved(config)
      setFeedback("saved")
    } catch {
      setFeedback("failed")
    } finally {
      setBusy(false)
    }
  }

  function change(value: Config) {
    setConfig(value)
    setFeedback(null)
  }

  return <>
    <Dialog open onOpenChange={open => { if (!open) void leave(true) }}>
      <DialogContent dismissOnEscape={!busy} showCloseButton={!busy} className="sm:max-w-xl"
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{t(`${protocol}Title`)}</DialogTitle>
          <DialogDescription>{t(`${protocol}Description`)}</DialogDescription>
        </DialogHeader>

        {configured === false && <p role="status" className="text-sm text-caution">{t("rdpGatewayMissing")}</p>}
        {gatewayFailed && (
          <div role="alert" className="workspace-toolbar justify-between text-sm text-negative">
            {t("rdpLoadFailed")}
            <Button size="sm" variant="outline" onClick={() => retryGateway(n => n + 1)}>{t("common:retry")}</Button>
          </div>
        )}
        {selected ? (
          <div className="flex items-center gap-2 border-b pb-3 text-sm">
            <Button size="icon-sm" variant="ghost" aria-label={t("desktopSwitch")} title={t("desktopSwitch")}
              disabled={busy} onClick={() => void leave(false)}><ArrowLeft /></Button>
            <span className="min-w-0 flex-1 break-all font-medium">{getServerShortName(selected)}</span>
            {selected.name && <span className="min-w-0 break-all font-mono text-xs text-muted-foreground">{selected.host}</span>}
          </div>
        ) : (
          <Input autoFocus value={search} aria-label={t(`${protocol}Search`)} placeholder={t(`${protocol}Search`)}
            onChange={event => { setSearch(event.target.value); setLoading(true) }} />
        )}
        {loading ? <p role="status" className="py-4 text-center text-sm text-muted-foreground">{t("common:loading")}</p>
          : loadFailed ? (
            <div role="alert" className="workspace-toolbar justify-between text-sm text-negative">
              {t(`${protocol}LoadFailed`)}
              <Button size="sm" variant="outline" onClick={() => retry(n => n + 1)}>{t("common:retry")}</Button>
            </div>
          ) : !selected ? (
            <ListScroll className="max-h-[48dvh]">
              <ul className="divide-y" aria-label={t(`${protocol}SelectServer`)}>
                {!hosts.length && <li className="py-6 text-center text-sm text-muted-foreground">{t("common:tableFilterEmpty")}</li>}
                {hosts.map(host => (
                  <li key={host.id}>
                    <button type="button" className="flex w-full items-center gap-2 rounded-md px-2 py-2.5 text-left text-sm hover:bg-muted"
                      onClick={() => { setLoading(true); setSelected(host) }}>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate font-medium" title={getServerShortName(host)}>{getServerShortName(host)}</span>
                        <span className="block truncate font-mono text-xs text-muted-foreground" title={host.host}>{host.host}{host.group && ` · ${host.group}`}</span>
                      </span>
                      <ChevronRight className="size-4 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            </ListScroll>
          ) : config && (
            <fieldset className="min-w-0 space-y-4" disabled={busy}>
              <Label className="flex items-center justify-between gap-3">
                {t(`${protocol}Enabled`)}
                <Switch checked={config.enabled} onCheckedChange={enabled => change({ ...config, enabled })} />
              </Label>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-2">
                  <Label htmlFor={id}>{t(`${protocol}Port`)}</Label>
                  <Input id={id} type="number" inputMode="numeric" min={1} max={65535} aria-invalid={!valid}
                    value={config.port || ""} onChange={event => change({ ...config, port: Number(event.target.value) })} />
                  {!valid && <p role="alert" className="text-xs text-negative">{servers("quickFormPortInvalid")}</p>}
                </div>
                {"security" in config && (
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-security`}>{t("rdpSecurity")}</Label>
                    <Select value={config.security} disabled={busy}
                      onValueChange={security => { if (security === "tls" || security === "nla") change({ ...config, security }) }}>
                      <SelectTrigger className="w-full" id={`${id}-security`}><SelectValue /></SelectTrigger>
                      <SelectContent><SelectItem value="nla">NLA</SelectItem><SelectItem value="tls">TLS</SelectItem></SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              {"tls" in config ? (
                <Label className="flex items-start gap-2 leading-5">
                  <Checkbox checked={config.tls} onCheckedChange={value => change({ ...config, tls: value === true })} />
                  {t("vncTLS")}
                </Label>
              ) : (
                <Label className="flex items-start gap-2 leading-5">
                  <Checkbox checked={config.ignore_certificate} onCheckedChange={value => change({ ...config, ignore_certificate: value === true })} />
                  {t("rdpIgnoreCertificate")}
                </Label>
              )}
              {dirty && <p className="text-xs leading-5 text-caution">{t(`${protocol}ConfigRevision`)}</p>}
              {feedback === "saved" && <p role="status" className="text-sm text-positive">{t("desktopSaved", { name: getServerShortName(selected) })}</p>}
              {feedback && feedback !== "saved" && <p role="alert" className="text-sm text-negative">{t(feedback === "failed" ? `${protocol}SaveFailed` : "desktopConnectFailed")}</p>}
              <DialogFooter>
                <Button variant="outline" disabled={busy} onClick={() => void leave(true)}>{t("common:cancel")}</Button>
                {dirty ? <Button disabled={busy || !valid} onClick={() => void save()}>{t(busy ? "common:saving" : `${protocol}Save`)}</Button>
                  : <Button disabled={busy || !valid || !config.enabled || (protocol === "rdp" && configured !== true)}
                    onClick={() => { if (onConnect(selected)) onOpenChange(false); else setFeedback("unavailable") }}>{t(`${protocol}Connect`)}</Button>}
              </DialogFooter>
            </fieldset>
          )}
      </DialogContent>
    </Dialog>
    {confirmDialog}
  </>
}
