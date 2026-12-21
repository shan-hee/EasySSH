import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react"
import { useTranslation } from "react-i18next"
import { Moon, Plus, Sun } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import type { DashboardOverview, OverviewRegionCount } from "@/lib/api/dashboard"
import { DashboardDirectory } from "./components/dashboard-directory"
import type { Activity, DirectoryServer } from "./components/dashboard-data"

interface ConsoleSession {
  id: string
  name: string
  serverId: string
  failed: boolean
}

// Only the development entry imports this file. No owner, transport, query cache,
// shell, native integration, credentials or terminal store is mounted here.
const places = [
  ["HK", "Hong Kong"], ["SG", "Singapore"], ["US", "United States"], ["AT", "Austria"],
  ["DE", "Germany"], ["FR", "France"], ["AX", "Åland Islands"], // known region, no globe coordinates
  ["KR", "South Korea"], ["JP", "Japan"], ["AU", "Australia"], ["NL", "Netherlands"],
  ["BE", "Belgium"], ["GB", "United Kingdom"], ["PL", "Poland"], ["CH", "Switzerland"],
  ["CA", "Canada"], ["NO", "Norway"],
]
const scenario = () => new URLSearchParams(window.location.search).get("scenario") ?? "normal"

type SampleHost = DirectoryServer & { reachability?: "reachable" | "unreachable"; autoConnect?: boolean; keepAlive?: boolean }

function sampleInventory(kind: string): SampleHost[] {
  const count = kind === "empty" ? 0 : kind === "dense" ? 144 : 12
  return Array.from({ length: count }, (_, index) => ({
    id: `sample-${index}`,
    os: index % 2 ? "Debian 12" : "Ubuntu 24.04",
    jumpServerId: index === 2 ? "sample-1" : index === 4 ? "sample-2" : undefined,
    countryCode: index === 8 ? "LAN" : undefined,
    keepAlive: index % 2 === 0,
    name: index === 1 ? "observability-edge-read-replica-jp-east-1.az02.internal.example"
      : `${["edge", "cache", "api", "batch"][index % 4]}-${places[index % (kind === "dense" ? places.length : 7)][0].toLowerCase()}-${index + 1}`,
    host: index % 4 === 1 ? `2001:db8:f00d:101::${index + 1}` : `192.0.2.${index + 1}`,
    username: "operator", port: index % 3 ? 22 : 2222,
    region: index === 9 || index % 9 === 8 ? undefined : places[index % (kind === "dense" ? places.length : 7)][1], group: index % 2 ? "Staging" : "Production",
    reachability: index % 7 === 5 ? "unreachable" : index % 4 === 3 ? undefined : "reachable",
    lastConnected: index % 3 ? new Date(Date.now() - (index + 1) * 1_800_000).toISOString() : undefined,
  }))
}

export default function ConsolePreview() {
  const { t, i18n } = useTranslation("dashboard")
  const { t: common } = useTranslation("common")
  const [kind] = useState(scenario)
  const [inventory, setInventory] = useState(() => sampleInventory(kind))
  const [editor, setEditor] = useState<SampleHost | "new" | null>(null)
  const nextId = useRef(inventory.length)
  const { confirm, confirmDialog } = useConfirmDialog()
  const [sessions, setSessions] = useState<ConsoleSession[]>(() => inventory.slice(0, 2).map(host => ({
    id: host.id, serverId: host.id, name: host.name || host.host, failed: false,
  })))
  const [message, setMessage] = useState("")
  const [failed, setFailed] = useState(kind === "failure")
  const [loading, setLoading] = useState(kind === "loading")
  const [dark, setDark] = useState(() => window.matchMedia("(prefers-color-scheme: dark)").matches)
  const [start] = useState(Date.now)
  const readOnly = kind === "restricted"

  useLayoutEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    return () => document.documentElement.classList.remove("dark")
  }, [dark])
  useEffect(() => {
    if (!loading) return
    const timer = window.setTimeout(() => { setLoading(false); setFailed(false) }, 950)
    return () => window.clearTimeout(timer)
  }, [loading])

  const snapshot = useMemo(() => {
    const online = new Set(sessions.filter(tab => !tab.failed).map(tab => tab.serverId))
    const distribution: OverviewRegionCount[] = places.flatMap(([code, label]) => {
      const servers = inventory.filter(item => item.region === label).map(host => ({
        ...host, name: host.name || host.host, connected: online.has(host.id),
      }))
      return servers.length ? [{ country_code: code, region: label, count: servers.length, servers }] : []
    })
    const overview: DashboardOverview = {
      stats: {
        total_servers: inventory.length, connected_servers: online.size,
        active_sessions: sessions.filter(tab => !tab.failed).length, today_executions: inventory.length ? 48 : 0,
      },
      distribution,
    }
    return overview
  }, [inventory, sessions])

  function connect(server?: SampleHost) {
    if (!server || readOnly) return
    const { id } = server
    const name = server.name || server.host
    const failed = server.reachability === "unreachable"
    const tab: ConsoleSession = { id, name, serverId: id, failed }
    setSessions(previous => [tab, ...previous.filter(session => session.id !== id)])
    if (!failed) {
      const lastConnected = new Date().toISOString()
      setInventory(items => items.map(item => item.id === id ? { ...item, lastConnected } : item))
    }
    setMessage(t(failed ? "reviewFailed" : "reviewOpened", { name }))
  }
  function save(host: SampleHost) {
    const name = host.name || host.host
    if (!host.id) host = { ...host, id: `sample-${nextId.current++}` }
    setInventory(items => [host, ...items.filter(item => item.id !== host.id)])
    setSessions(tabs => tabs.filter(tab => tab.serverId !== host.id))
    setEditor(null)
    if (host.autoConnect) connect(host)
    else setMessage(t("reviewSaved", { name }))
  }
  async function remove(host: SampleHost) {
    const name = host.name || host.host
    if (!await confirm({ description: t("reviewDelete", { name }), variant: "destructive", confirmText: t("reviewRemove") })) return
    setSessions(tabs => tabs.filter(tab => tab.serverId !== host.id))
    setInventory(items => items.filter(item => item.id !== host.id))
    setMessage(t("reviewDeleted", { name }))
  }
  function interrupt() {
    const kept = new Set(inventory.filter(item => item.keepAlive).map(item => item.id))
    setSessions(tabs => tabs.filter(tab => tab.serverId && kept.has(tab.serverId)))
    setMessage(t("reviewSlept"))
  }

  const activities: Activity[] = inventory.slice(0, 6).map((host, i) => ({
    id: host.id, server_id: host.id, server_name: host.name || host.host,
    type: i === 0 ? "connection" : i === 4 ? "transfer" : "execution",
    action: "run", source: ["ssh", "agent", "mcp", "ai", "sftp", "automation"][i],
    status: i === 5 ? "failure" : "success", created_at: new Date(start - (i + 1) * 240000).toISOString(),
    title: ["SSH", "uptime", "list_files", "df -h", "SFTP", "backup.sh"][i],
  }))
  const issues = activities.filter(row => row.status === "failure")
  const schedules = inventory.slice(0, 3).map((host, i) => ({
    id: host.id, server_ids: [host.id], task_name: ["backup.sh", "health-check", "logrotate"][i],
    next_run_at: new Date(start + (i + 1) * 1800000).toISOString(),
  }))
  const visible = !failed && !loading
  return (
    <main className="fixed inset-0 flex flex-col overflow-hidden bg-background text-foreground">
      <header className="workspace-gutters flex h-(--header-height) shrink-0 items-center justify-between gap-2 md:h-16">
        <span className="workspace-page-title min-w-0 truncate">{t("reviewTitle")}</span>
        <div className="workspace-toolbar">
          <Button variant="ghost" size="sm" asChild><a href="/_preview/workspace">{i18n.language.startsWith("zh") ? "任务" : "Tasks"}</a></Button>
          <Button variant="ghost" size="sm" onClick={() => void i18n.changeLanguage(i18n.language === "zh-CN" ? "en-US" : "zh-CN")}>
            {i18n.language === "zh-CN" ? "English" : "中文"}
          </Button>
          <Button variant="ghost" size="icon-sm" aria-label={common("themeToggleLabel")} onClick={() => setDark(value => !value)}>
            {dark ? <Sun /> : <Moon />}
          </Button>
        </div>
      </header>
      <DashboardDirectory
        inventory={visible ? inventory.map(host => ({ ...host, connected: sessions.some(s => s.id === host.id && !s.failed) })) : []}
        initialOrigin="sample-0"
        activities={visible ? activities : undefined}
        issues={visible ? { records: issues, total: issues.length } : undefined}
        schedules={visible ? schedules : undefined}
        trend={visible && inventory.length ? [2, 6, 4, 9, 5, 3, 7, 4, 3, 5].map((started, i) => ({ label: i + ":00", started })) : undefined}
        overview={failed || loading ? undefined : snapshot}
        loading={loading}
        refreshing={loading}
        failed={failed}
        onRefresh={() => { setMessage(""); setLoading(true) }}
        onConnect={readOnly ? undefined : id => connect(inventory.find(host => host.id === id))}
        hostActions={readOnly ? undefined : server => {
          const host = inventory.find(item => item.id === server.id)
          return host && (
            <div className="workspace-toolbar">
              <Button size="sm" variant="outline" onClick={() => setEditor(host)}>{t("reviewEdit")}</Button>
              <Button size="sm" variant="ghost" className="text-negative" onClick={() => void remove(host)}>{t("reviewRemove")}</Button>
            </div>
          )
        }}
      />
      <div className="workspace-gutters flex items-center gap-2 py-2">
          {!readOnly && !failed && !loading && <>
            <Button onClick={() => setEditor("new")}><Plus />{t("reviewNew")}</Button>
            {sessions.length > 0 && <Button variant="outline" onClick={interrupt}>{t("reviewSleep")}</Button>}
          </>}
          <span role="status" className="break-all text-sm text-muted-foreground">{message || t(readOnly ? "reviewReadOnly" : "reviewNote")}</span>
      </div>
      {editor && <SampleEditor host={editor === "new" ? undefined : editor} onSave={save} onCancel={() => setEditor(null)} />}
      {confirmDialog}
    </main>
  )
}

function SampleEditor({ host, onSave, onCancel }: {
  host?: SampleHost
  onSave: (next: SampleHost) => void
  onCancel: () => void
}) {
  const { t } = useTranslation("dashboard")
  const { t: server } = useTranslation("servers")
  const { confirm, confirmDialog } = useConfirmDialog()
  const [initial] = useState(() => ({
    name: host?.name ?? "", host: host?.host ?? "", port: String(host?.port ?? 22),
    username: host?.username ?? "operator", group: host?.group ?? "",
    region: host?.region ?? places[0][1], autoConnect: !!host?.autoConnect, keepAlive: !!host?.keepAlive,
  }))
  const [draft, setDraft] = useState(initial)
  const [error, setError] = useState("")
  async function cancel() {
    if (JSON.stringify(initial) === JSON.stringify(draft)
      || await confirm({ title: server("discardDraft"), description: t("reviewDiscard"), confirmText: server("discard"), variant: "destructive" })) onCancel()
  }
  function save() {
    const port = Number(draft.port)
    if (!/^\S+$/.test(draft.host.trim()) || !/^\S+$/.test(draft.username.trim())) return setError(t("reviewFieldRequired"))
    if (!/^\d{1,5}$/.test(draft.port) || port < 1 || port > 65535) return setError(server("quickFormPortInvalid"))
    onSave({
      ...host, ...draft, id: host?.id ?? "", name: draft.name.trim(), port,
      host: draft.host.trim(), username: draft.username.trim(), group: draft.group.trim(),
      reachability: host && host.host === draft.host.trim() && host.port === port ? host.reachability : undefined,
    })
  }
  return <>
    <Dialog open onOpenChange={value => { if (!value) void cancel() }}>
      <DialogContent dismissOnEscape onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}>
        <DialogHeader>
          <DialogTitle>{t(host ? "reviewEdit" : "reviewNew")}</DialogTitle>
          <DialogDescription>{t("reviewPrompt")}</DialogDescription>
        </DialogHeader>
        <form autoComplete="off" className="space-y-4" onSubmit={event => { event.preventDefault(); save() }}>
          <div className="grid gap-3 sm:grid-cols-2">
            {(["name", "host", "port", "username", "group"] as const).map(key => (
              <div key={key} className={key === "name" ? "space-y-2 sm:col-span-2" : "space-y-2"}>
                <Label htmlFor={`sample-${key}`}>{server({
                  name: "quickFormNameLabel", host: "quickFormHostLabel", port: "quickFormPortLabel",
                  username: "quickFormUsernameLabel", group: "quickFormGroupLabel",
                }[key])}</Label>
                <Input id={`sample-${key}`} required={key !== "name" && key !== "group"}
                  inputMode={key === "port" ? "numeric" : undefined} spellCheck={false}
                  placeholder={key === "host" ? "192.0.2.30" : undefined}
                  value={draft[key]} onChange={event => { setDraft({ ...draft, [key]: event.target.value }); setError("") }} />
              </div>
            ))}
            <div className="space-y-2">
              <Label htmlFor="sample-region">{t("region")}</Label>
              <Select value={draft.region} onValueChange={region => setDraft({ ...draft, region })}>
                <SelectTrigger id="sample-region" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>{places.map(([code, name]) => <SelectItem key={code} value={name}>{name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
          </div>
          {(["autoConnect", "keepAlive"] as const).map(key => (
            <Label key={key} className="flex items-center gap-2">
              <Checkbox checked={draft[key]} onCheckedChange={checked => setDraft({ ...draft, [key]: checked === true })} />
              {t(key === "autoConnect" ? "reviewDefault" : "reviewKeep")}
            </Label>
          ))}
          {error && <p role="alert" className="text-sm text-negative">{error}</p>}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => void cancel()}>{t("common:cancel")}</Button>
            <Button type="submit">{t("common:save")}</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    {confirmDialog}
  </>
}
