import { useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { AlertTriangle, Check, Clock3, Edit, GitCompare, Save, Settings2, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { ListScroll } from "@/components/ui/scroll-area"
import { Switch } from "@/components/ui/switch"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { UnifiedDiffView } from "./unified-diff-view"
import { OpsContextOverview, type ProfileTarget } from "./ops-context-overview"
import { OPS_LIMIT_KIB, opsContentBytes, reviewOpsContextProposal, setOpsMaintenance, upsertOpsContext, useAIMCPPreviewStore } from "@/lib/ai-mcp-preview"

export { type ProfileTarget }
function docKey(target: ProfileTarget) { return target.type + ":" + target.id }

export function OpsContextManager({ target, servers = [], aiStatus }: {
  target: ProfileTarget
  servers?: import("@/lib/server-types").Server[]
  aiStatus?: "ready" | "checking" | "error" | "unconfigured" | "unavailable"
}) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  const store = useAIMCPPreviewStore()
  const key = docKey(target)
  const doc = store.ops_contexts.find(item => item.scope_type === target.type && item.scope_id === target.id)
  const maintenance = store.ops_maintenance[key] ?? { automatic: true, ai: false }
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(doc?.content_markdown ?? "")
  const [tab, setTab] = useState("overview")
  const proposals = store.ops_proposals.filter(item =>
    item.status === "pending" && item.scope_type === target.type && item.scope_id === target.id)
  const pendingCount = proposals.length + Number(Boolean(doc?.conflict))
  const history = store.ops_history.filter(item => item.scope_type === target.type && item.scope_id === target.id)
  const bytes = opsContentBytes(editing ? draft : doc?.content_markdown ?? "")
  const limit = OPS_LIMIT_KIB[target.type] * 1024
  const usage = `${Math.ceil(bytes / 1024)} KiB / ${OPS_LIMIT_KIB[target.type]} KiB`
  const statusLabel = aiStatus === "ready" ? t("aiReady") : aiStatus === "checking" ? t("aiChecking") : aiStatus === "unconfigured" ? t("aiUnconfigured") : aiStatus === "unavailable" ? t("aiUnavailable") : t("aiError")
  const save = (content: string) => {
    const ok = upsertOpsContext({
      scope_type: target.type,
      scope_id: target.id,
      scope_label: target.label,
      content_markdown: content,
    }, doc?.version ?? 0, true)
    if (!ok) {
      toast.error(t("saveFailed"))
      return
    }
    setEditing(false)
    toast.success(t("saved"))
  }
  const startEditing = () => { setDraft(doc?.content_markdown ?? ""); setEditing(true); setTab("overview") }
  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="truncate text-xl font-semibold tracking-tight">{target.label}</h1>
            {target.demo && <Badge variant="secondary">{t("example")}</Badge>}
            {doc?.conflict && <Badge variant="warning"><AlertTriangle className="mr-1 size-3" />{t("needsReview")}</Badge>}
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{t(target.type)}</span>
            {doc && <>
              <span>v{doc.version}</span>
              <span>{t("updatedBy", { name: doc.updated_by })}</span>
              <LogTimestamp value={doc.updated_at} inline />
            </>}
          </div>
        </div>
        <div className="ml-auto flex shrink-0 items-center gap-1.5">
          {editing ? (
            <>
              <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
                <X />{t("cancel")}
              </Button>
              <Button type="button" size="sm" disabled={bytes > limit} onClick={() => save(draft)}>
                <Save />{t("save")}
              </Button>
            </>
          ) : (
            <>
              <Popover>
                <PopoverTrigger asChild>
                  <Button variant="outline" size="sm"><Settings2 />{t("maintenance")}</Button>
                </PopoverTrigger>
                <PopoverContent align="end" className="w-80 space-y-4">
                  <div>
                    <h2 className="font-medium">{t("maintenance")}</h2>
                    <p className="mt-1 text-xs leading-5 text-muted-foreground">{t("maintenanceHint")}</p>
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="ops-automatic">{t("automatic")}</Label>
                    <Switch id="ops-automatic" checked={maintenance.automatic} onCheckedChange={value => setOpsMaintenance(key, value)} />
                  </div>
                  <div className="flex items-center justify-between gap-4">
                    <Label htmlFor="ops-ai">
                      {t("aiMaintenance")}
                      <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{statusLabel}</span>
                    </Label>
                    <Switch id="ops-ai" checked={maintenance.ai} disabled={!maintenance.automatic || aiStatus !== "ready"}
                      onCheckedChange={value => setOpsMaintenance(key, maintenance.automatic, value)} />
                  </div>
                </PopoverContent>
              </Popover>
              <Button size="sm" onClick={startEditing}><Edit />{t("edit")}</Button>
            </>
          )}
        </div>
      </header>
      {editing ? (
        <section className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto rounded-lg border border-divider bg-surface p-4">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-2">
            <Label htmlFor="ops-context-editor">{t("editorLabel")}</Label>
            <span className={bytes > limit ? "text-xs text-negative" : "text-xs text-muted-foreground"}>{usage}</span>
          </div>
          <Textarea
            id="ops-context-editor"
            value={draft}
            onChange={event => setDraft(event.target.value)}
            className="scrollbar-custom field-sizing-fixed flex-1 resize-none overflow-y-auto font-mono text-xs leading-5"
            placeholder={t("editorPlaceholder")}
          />
          <p className="text-xs text-muted-foreground">{t("editorHint")}</p>
        </section>
      ) : (
        <Tabs value={tab} onValueChange={setTab} className="min-h-0 flex-1">
          <div className="flex shrink-0 flex-wrap items-center justify-between gap-3">
            <TabsList variant="underline" className="min-w-0">
              <TabsTrigger value="overview">{t("overview")}</TabsTrigger>
              <TabsTrigger value="history">{t("history")}</TabsTrigger>
              <TabsTrigger value="proposals">
                {t("pending")}
                {pendingCount > 0 && <Badge variant="warning" className="h-4 px-1 text-[10px]">{pendingCount}</Badge>}
              </TabsTrigger>
            </TabsList>
            {target.type === "server" && (
              <span className="text-xs text-muted-foreground">{maintenance.automatic ? t("automaticOn") : t("automaticOff")}</span>
            )}
          </div>
          <ListScroll outside key={tab} className="min-h-0 flex-1" contentClassName="pt-3 pb-5">
            <TabsContent value="overview">
              <OpsContextOverview target={target} servers={servers} content={doc?.content_markdown ?? ""}
                capacity={usage} automatic={maintenance.automatic} />
            </TabsContent>
            <TabsContent value="history" className="space-y-3">
              {history.length === 0 && <Empty icon={<Clock3 />} text={t("noHistory")} />}
              {history.map(item => (
                <div key={item.id + item.version} className="flex items-center justify-between gap-3 border-b border-divider py-3 text-sm">
                  <span>v{item.version} · {item.updated_by}</span>
                  <span className="text-xs text-muted-foreground"><LogTimestamp value={item.updated_at} inline /></span>
                </div>
              ))}
            </TabsContent>
            <TabsContent value="proposals" className="space-y-4">
              {doc?.conflict && <Conflict local={doc.content_markdown} remote={doc.conflict.remote_content} onResolve={save} />}
              {!pendingCount && <Empty icon={<Sparkles />} text={t("noProposals")} />}
              {proposals.map(proposal => (
                <article key={proposal.id} className="space-y-3 border-b border-divider pb-5">
                  <h3 className="font-medium">{proposal.reason}</h3>
                  <p className="text-xs text-muted-foreground">
                    {proposal.proposed_by} · <LogTimestamp value={proposal.created_at} inline />
                  </p>
                  <UnifiedDiffView diff={proposal.diff} title={t("suggestedDiff")} />
                  <div className="flex gap-2">
                    <Button size="sm" onClick={() => {
                      if (!reviewOpsContextProposal(proposal.id, "applied").ok) toast.error(t("saveFailed"))
                    }}><Check />{t("apply")}</Button>
                    <Button size="sm" variant="ghost" onClick={() => reviewOpsContextProposal(proposal.id, "dismissed")}>
                      <X />{t("dismiss")}
                    </Button>
                  </div>
                </article>
              ))}
            </TabsContent>
          </ListScroll>
        </Tabs>
      )}
    </main>
  )
}

function Conflict({ local, remote, onResolve }: {
  local: string
  remote: string
  onResolve: (content: string) => void
}) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  return (
    <div className="space-y-3 rounded-md border border-caution/40 bg-caution/5 p-3">
      <p className="flex items-center gap-2 text-sm"><GitCompare className="size-4" />{t("conflictHint")}</p>
      <div className="flex gap-2">
        <Button size="sm" onClick={() => onResolve(local)}>{t("keepLocal")}</Button>
        <Button size="sm" variant="outline" onClick={() => onResolve(remote)}>{t("useRemote")}</Button>
      </div>
    </div>
  )
}

function Empty({ icon, text }: { icon: ReactNode; text: string }) { return <div className="grid min-h-24 place-items-center gap-2 border border-dashed border-divider p-6 text-sm text-muted-foreground">{icon}{text}</div> }
