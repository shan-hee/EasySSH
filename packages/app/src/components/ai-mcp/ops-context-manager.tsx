import { useEffect, useMemo, useState, type ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { Check, ChevronDown, Clock3, Edit, FilePlus2, RefreshCw, RotateCcw, Save, Sparkles, X } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { ListScroll } from "@/components/ui/scroll-area"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Textarea } from "@/components/ui/textarea"
import { LogTimestamp } from "@/components/logs/log-table-parts"
import { buildUnifiedDiff } from "@/lib/unified-diff"
import { cn } from "@/lib/utils"
import { UnifiedDiffView } from "./unified-diff-view"
import { OpsContextOverview, type ProfileTarget } from "./ops-context-overview"
import { buildServerAuditPrompt, getOpsContextTemplates } from "./ops-context-templates"
import { opsContextApi, OPS_LIMIT_KIB, opsContentBytes, type OpsContext, type OpsContextProposal, type OpsContextRevision } from "@/lib/api/ops-context"
import type { Server } from "@/lib/server-types"

export { type ProfileTarget }

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

function formatActorLabel(actor: string | undefined): string | null {
  const value = actor?.trim()
  if (!value || UUID_PATTERN.test(value)) return null
  return value
}

function resolveProposalDiff(currentContent: string, proposal: OpsContextProposal): string {
  const stored = proposal.diff?.trim() ?? ""
  if (stored && stored.includes("@@ ")) {
    return proposal.diff
  }
  const computed = buildUnifiedDiff(currentContent, proposal.proposed_content, "ops-context.md")
  return computed || proposal.diff
}

export function OpsContextManager({
  target,
  servers = [],
  contexts,
  history,
  proposals,
  loading = false,
  error = false,
  onAuditWithAI,
  onRetry,
  onRefresh,
}: {
  target: ProfileTarget
  servers?: Server[]
  contexts: OpsContext[]
  history: OpsContextRevision[]
  proposals: OpsContextProposal[]
  loading?: boolean
  error?: boolean
  onAuditWithAI?: (server: Server, prompt: string) => void
  onRetry: () => void
  onRefresh: () => void
}) {
  const { t, i18n } = useTranslation("automation", { keyPrefix: "opsContext" })
  const scopeId = target.type === "global" ? "" : target.id
  const doc = contexts.find(item => item.scope_type === target.type && item.scope_id === scopeId)
  const targetProposals = proposals.filter(item => item.status === "pending" && item.scope_type === target.type && item.scope_id === scopeId)
  const targetHistory = useMemo(
    () => history
      .filter(item => item.scope_type === target.type && item.scope_id === scopeId)
      .sort((a, b) => b.version - a.version),
    [history, scopeId, target.type],
  )
  const templates = useMemo(() => getOpsContextTemplates(target.type, i18n.language), [i18n.language, target.type])
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState("")
  const [tab, setTab] = useState("overview")
  const [saving, setSaving] = useState(false)
  const [collecting, setCollecting] = useState(false)
  const [expandedRevision, setExpandedRevision] = useState<string | null>(null)
  const [revisionView, setRevisionView] = useState<"diff" | "content">("diff")
  const bytes = opsContentBytes(editing ? draft : doc?.content_markdown ?? "")
  const limit = OPS_LIMIT_KIB[target.type] * 1024
  const usage = `${Math.ceil(bytes / 1024)} KiB / ${OPS_LIMIT_KIB[target.type]} KiB`

  useEffect(() => {
    if (!editing) setDraft(doc?.content_markdown ?? "")
  }, [doc?.content_markdown, editing])

  const save = async (content: string, successKey: "saved" | "restored" = "saved") => {
    setSaving(true)
    try {
      await opsContextApi.upsert({
        scope_type: target.type,
        scope_id: scopeId || undefined,
        content_markdown: content,
        expected_version: doc?.version ?? 0,
      })
      setEditing(false)
      toast.success(t(successKey))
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

  const insertTemplate = (content: string) => {
    setDraft(current => {
      const trimmed = current.trimEnd()
      return trimmed ? `${trimmed}\n\n${content}` : content
    })
  }

  const review = async (proposal: OpsContextProposal, status: "applied" | "dismissed") => {
    try {
      await opsContextApi.reviewProposal(proposal.id, status)
      toast.success(t(status === "applied" ? "proposalApplied" : "proposalDismissed"))
      onRefresh()
    } catch {
      toast.error(t("proposalConflict"))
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

  const auditWithAI = () => {
    if (target.type !== "server" || !target.server || !onAuditWithAI) return
    onAuditWithAI(target.server, buildServerAuditPrompt(target.server, doc?.version, i18n.language))
  }

  const updatedByLabel = formatActorLabel(doc?.updated_by)

  return (
    <main className="flex min-h-0 min-w-0 flex-1 flex-col gap-4">
      <header className="flex shrink-0 flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h1 className="truncate text-xl font-semibold tracking-tight">{target.label}</h1>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
            <span>{t(target.type)}</span>
            {doc && <>
              <span>v{doc.version}</span>
              {updatedByLabel && <span>{t("updatedBy", { name: updatedByLabel })}</span>}
              <LogTimestamp value={doc.updated_at} inline />
            </>}
          </div>
        </div>
        {!editing && <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          {target.type === "server" && onAuditWithAI && target.server && (
            <Button size="sm" variant="outline" onClick={auditWithAI}>
              <Sparkles />{t("auditWithAI")}
            </Button>
          )}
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
            <span className={bytes > limit ? "text-xs text-negative tabular-nums" : "text-xs text-muted-foreground tabular-nums"}>{usage}</span>
          </div>
          {templates.length > 0 && (
            <div className="flex shrink-0 flex-wrap items-center gap-1.5">
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <FilePlus2 className="size-3.5" />
                {t("insertTemplate")}
              </span>
              {templates.map(template => (
                <Button
                  key={template.id}
                  type="button"
                  size="sm"
                  variant="outline"
                  className="h-7 px-2.5 text-xs"
                  onClick={() => insertTemplate(template.content)}
                >
                  {t(template.labelKey)}
                </Button>
              ))}
            </div>
          )}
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
              <TabsContent value="history" className="space-y-1">
                {targetHistory.length === 0 && <Empty icon={<Clock3 />} text={t("noHistory")} />}
                {targetHistory.map((item, index) => {
                  const key = `${item.id}-${item.version}`
                  const open = expandedRevision === key
                  const isCurrent = doc?.version === item.version
                  const previous = targetHistory[index + 1]
                  const actor = formatActorLabel(item.updated_by)
                  const revisionDiff = open
                    ? buildUnifiedDiff(previous?.content_markdown ?? "", item.content_markdown, `v${item.version}.md`)
                    : ""
                  return (
                    <div key={key} className="border-b border-divider">
                      <button
                        type="button"
                        aria-expanded={open}
                        onClick={() => setExpandedRevision(open ? null : key)}
                        className="flex w-full items-center justify-between gap-3 py-3 text-left text-sm transition-colors hover:text-foreground"
                      >
                        <span className="flex min-w-0 items-center gap-2">
                          <ChevronDown className={cn("size-4 shrink-0 text-muted-foreground transition-transform", !open && "-rotate-90")} />
                          <span className="font-medium tabular-nums">v{item.version}</span>
                          {isCurrent && <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">{t("currentVersion")}</Badge>}
                          {actor && <span className="truncate text-xs text-muted-foreground">{actor}</span>}
                        </span>
                        <span className="shrink-0 text-xs text-muted-foreground"><LogTimestamp value={item.created_at} inline /></span>
                      </button>
                      {open && (
                        <div className="space-y-3 pb-4 pl-6">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="inline-flex rounded-md bg-muted/60 p-0.5 text-xs" role="group">
                              <button
                                type="button"
                                aria-pressed={revisionView === "diff"}
                                onClick={() => setRevisionView("diff")}
                                className={cn(
                                  "rounded px-2 py-1 font-medium transition-colors",
                                  revisionView === "diff" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {t("viewDiff")}
                              </button>
                              <button
                                type="button"
                                aria-pressed={revisionView === "content"}
                                onClick={() => setRevisionView("content")}
                                className={cn(
                                  "rounded px-2 py-1 font-medium transition-colors",
                                  revisionView === "content" ? "bg-background text-foreground shadow-xs" : "text-muted-foreground hover:text-foreground",
                                )}
                              >
                                {t("viewContent")}
                              </button>
                            </div>
                            {!isCurrent && (
                              <Button
                                type="button"
                                size="sm"
                                variant="outline"
                                disabled={saving}
                                onClick={() => void save(item.content_markdown, "restored")}
                              >
                                <RotateCcw />{t("restoreVersion")}
                              </Button>
                            )}
                          </div>
                          {revisionView === "diff" ? (
                            <UnifiedDiffView diff={revisionDiff} emptyLabel={t("noDiff")} />
                          ) : (
                            <pre className="scrollbar-custom max-h-72 overflow-auto rounded-md border border-divider bg-surface-hover p-3 font-mono text-xs leading-5 whitespace-pre-wrap [overflow-wrap:anywhere]">
                              {item.content_markdown || t("emptyRevision")}
                            </pre>
                          )}
                        </div>
                      )}
                    </div>
                  )
                })}
              </TabsContent>
              <TabsContent value="proposals" className="space-y-4">
                {targetProposals.length === 0 && <Empty icon={<Sparkles />} text={t("noProposals")} />}
                {targetProposals.map(proposal => {
                  const proposedBy = formatActorLabel(proposal.proposed_by)
                  const diff = resolveProposalDiff(doc?.content_markdown ?? "", proposal)
                  return (
                    <article key={proposal.id} className="space-y-3 border-b border-divider pb-5">
                      <h3 className="font-medium">{proposal.reason}</h3>
                      <p className="text-xs text-muted-foreground">
                        {proposedBy ? `${proposedBy} · ` : null}
                        <LogTimestamp value={proposal.created_at} inline />
                      </p>
                      <UnifiedDiffView diff={diff} title={t("suggestedDiff")} />
                      <div className="flex gap-2">
                        <Button size="sm" onClick={() => void review(proposal, "applied")}><Check />{t("apply")}</Button>
                        <Button size="sm" variant="ghost" onClick={() => void review(proposal, "dismissed")}>
                          <X />{t("dismiss")}
                        </Button>
                      </div>
                    </article>
                  )
                })}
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
