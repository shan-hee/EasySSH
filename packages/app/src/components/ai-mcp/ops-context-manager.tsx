import { useEffect, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Check, Clock3, Edit, RefreshCw, Save, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ListScroll } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { UnifiedDiffView } from "./unified-diff-view"
import { OpsContextOverview, type ProfileTarget } from "./ops-context-overview"
import { opsContextApi, OPS_LIMIT_KIB, opsContentBytes, type OpsContext, type OpsContextProposal, type OpsContextRevision } from "@/lib/api/ops-context"

export { type ProfileTarget }

export function OpsContextManager({
  target,
  servers = [],
  contexts,
  history,
  proposals,
  loading = false,
  error = false,
  onRetry,
  onRefresh,
}: {
  target: ProfileTarget
  servers?: import("@/lib/server-types").Server[]
  contexts: OpsContext[]
  history: OpsContextRevision[]
  proposals: OpsContextProposal[]
  loading?: boolean
  error?: boolean
  onRetry: () => void
  onRefresh: () => void
}) {
  const { t } = useTranslation("automation", { keyPrefix: "opsContext" })
  const scopeId = target.type === "global" ? "" : target.id
  const doc = contexts.find(item => item.scope_type === target.type && item.scope_id === scopeId)
  const targetProposals = proposals.filter(item => item.status === "pending" && item.scope_type === target.type && item.scope_id === scopeId)
  const targetHistory = history.filter(item => item.scope_type === target.type && item.scope_id === scopeId)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [tab, setTab] = useState("overview")
  const [saving, setSaving] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const bytes = opsContentBytes(editing ? draft : doc?.content_markdown ?? "")
  const limit = OPS_LIMIT_KIB[target.type] * 1024
  const usage = `${Math.ceil(bytes / 1024)} KiB / ${OPS_LIMIT_KIB[target.type]} KiB`

  useEffect(() => {
    if (!editing) setDraft(doc?.content_markdown ?? "")
  }, [doc?.content_markdown, editing])

  const save = async (content: string) => {
    setSaving(true)
    try {
      await opsContextApi.upsert({
        scope_type: target.type,
        scope_id: scopeId || undefined,
        content_markdown: content,
        expected_version: doc?.version ?? 0,
      })
      setEditing(false)
      toast.success(t("saved"))
      onRefresh()
    } catch {
      toast.error(t("saveFailed"))
    } finally {
      setSaving(false)
    }
  }

  const startEditing = () => {
    setDraft(doc?.content_markdown ?? "")
    setEditing(true)
    setTab("overview")
  }

  const review = async (proposal: OpsContextProposal, status: "applied" | "dismissed") => {
    try {
      await opsContextApi.reviewProposal(proposal.id, status)
      onRefresh()
    } catch {
      toast.error(t("saveFailed"))
    }
  }

  const collect = async () => {
    if (target.type !== "server" || !target.id) return
    setCollecting(true)
    try {
      await opsContextApi.collectServer(target.id)
      toast.success(t("collectionQueued"))
      onRefresh()
    } catch {
      toast.error(t("collectionFailed"))
    } finally {
      setCollecting(false)
    }
  }

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight">{target.label}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{t(target.type)}</span>
            {doc && <>
              <span>v{doc.version}</span>
              <span>{t("updatedBy", { name: doc.updated_by })}</span>
              <LogTimestamp value={doc.updated_at} inline />
            </>}
          </div>
        </div>
        {!editing && <div className="flex shrink-0 items-center gap-1.5">
          {target.type === "server" && <Button size="sm" variant="outline" disabled={collecting} onClick={() => void collect()}>
            <RefreshCw className={collecting ? "animate-spin" : ""} />{t("collectFacts")}
          </Button>}
          <Button size="sm" onClick={startEditing}><Edit />{t("edit")}</Button>
        </div>}
        {editing && <div className="flex shrink-0 items-center gap-1.5">
          <Button type="button" size="sm" variant="outline" onClick={() => setEditing(false)}>
            <X />{t("cancel")}
          </Button>
          <Button type="button" size="sm" disabled={bytes > limit || saving} onClick={() => void save(draft)}>
            <Save />{t("save")}
          </Button>
        </div>}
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
                {targetProposals.length > 0 && <Badge variant="warning" className="h-4 px-1 text-[10px]">{targetProposals.length}</Badge>}
              </TabsTrigger>
            </TabsList>
          </div>
          <ListScroll outside key={tab} className="min-h-0 flex-1" contentClassName="pt-3 pb-5">
            {loading ? <p className="py-8 text-center text-sm text-muted-foreground">{t("loading")}</p> : error ? (
              <div className="flex flex-col items-center gap-2 py-8 text-sm text-muted-foreground">
                <span>{t("loadFailed")}</span>
                <Button size="sm" variant="outline" onClick={onRetry}>{t("retry")}</Button>
              </div>
            ) : null}
            {!loading && !error && <>
              <TabsContent value="overview">
                <OpsContextOverview target={target} servers={servers} content={doc?.content_markdown ?? ""}
                  capacity={usage} contexts={contexts} />
              </TabsContent>
              <TabsContent value="history" className="space-y-3">
                {targetHistory.length === 0 && <Empty icon={<Clock3 />} text={t("noHistory")} />}
                {targetHistory.map(item => (
                  <div key={item.id + item.version} className="flex items-center justify-between gap-3 border-b border-divider py-3 text-sm">
                    <span>v{item.version} · {item.updated_by}</span>
                    <span className="text-xs text-muted-foreground"><LogTimestamp value={item.created_at} inline /></span>
                  </div>
                ))}
              </TabsContent>
              <TabsContent value="proposals" className="space-y-4">
                {targetProposals.length === 0 && <Empty icon={<Sparkles />} text={t("noProposals")} />}
                {targetProposals.map(proposal => (
                  <article key={proposal.id} className="space-y-3 border-b border-divider pb-5">
                    <h3 className="font-medium">{proposal.reason}</h3>
                    <p className="text-xs text-muted-foreground">
                      {proposal.proposed_by} · <LogTimestamp value={proposal.created_at} inline />
                    </p>
                    <UnifiedDiffView diff={proposal.diff} title={t("suggestedDiff")} />
                    <div className="flex gap-2">
                      <Button size="sm" onClick={() => void review(proposal, "applied")}><Check />{t("apply")}</Button>
                      <Button size="sm" variant="ghost" onClick={() => void review(proposal, "dismissed")}>
                        <X />{t("dismiss")}
                      </Button>
                    </div>
                  </article>
                ))}
              </TabsContent>
            </>}
          </ListScroll>
        </Tabs>
      )}
    </main>
  )
}

function Empty({ icon, text }: { icon: ReactNode; text: string }) {
  return <div className="grid min-h-24 place-items-center gap-2 border border-dashed border-divider p-6 text-sm text-muted-foreground">{icon}{text}</div>
}
