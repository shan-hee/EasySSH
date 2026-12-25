import { useState, type FormEvent } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import {
  CheckCircle2,
  Clock,
  KeyRound,
  Loader2,
  ShieldCheck,
  TriangleAlert,
  Zap,
} from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import { CopyButton, MCPConnection } from "./mcp-connection"
import {
  TokenDetailedPermissionsFields,
  TokenQuickAuthorizationFields,
} from "./token-authorization-editor"
import { automationApi } from "@/lib/api/automation"
import type { Grant } from "@/lib/api/grants"
import { scriptsApi } from "@/lib/api/scripts"
import { serversApi } from "@/lib/api/servers"
import { apiFetch } from "@/lib/api-client"
import { getErrorMessage } from "@/lib/error-utils"
import type { components } from "@/generated/openapi"
import { queryKeys } from "@/lib/query-keys"
import { readCatalog } from "@/lib/paged-catalog"
import { loadAllServers } from "@/lib/server-utils"
import {
  newTokenAuthorization,
  tokenAuthorizationIssue,
  tokenResources,
  type TokenAuthorizationDraft,
} from "@/lib/token-authorization"
import { cn } from "@/lib/utils"

export const expiryDays = [7, 30, 90, 180, 365]
const tempExpiryMinutes = [30, 120] as const

const PERMISSION_TAB_ISSUES = new Set([
  "selectPermissions",
  "selectScripts",
  "scriptChanged",
  "invalidParameters",
])

async function loadActiveGrants() {
  const grants: Grant[] = []
  for (let offset = 0; ; offset += 100) {
    const page = await apiFetch<components["schemas"]["GrantList"]>(`/grants?limit=100&offset=${offset}`)
    grants.push(...page.items)
    if (!page.items.length || grants.length >= page.total) break
  }
  return grants.filter((grant) => !grant.revoked_at && (!grant.expires_at || Date.parse(grant.expires_at) > Date.now()))
}

export async function loadTokenSources({ signal }: { signal: AbortSignal }) {
  const [servers, scripts, grants] = await Promise.all([
    loadAllServers((params) => serversApi.list(params)),
    readCatalog(page => scriptsApi.list({ page, limit: 100 }), signal),
    loadActiveGrants(),
  ])
  return { servers, scripts, grants }
}

export function CreateTokenDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const [secret, setSecret] = useState("")
  const [busy, setBusy] = useState(false)
  // Dialog blocks outside clicks and Escape so the new token is not dismissed before it is copied.
  return (
    <Dialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
      <DialogContent
        showCloseButton={!busy}
        dismissOnEscape={!busy}
        onExitComplete={() => setSecret("")}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-2xl`}
      >
        {secret ? (
          <TokenCreated token={secret} onDone={() => onOpenChange(false)} />
        ) : (
          <CreateTokenForm busy={busy} setBusy={setBusy} onCreated={setSecret} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function CreateTokenForm({ onCreated, busy, setBusy }: { onCreated: (token: string) => void; busy: boolean; setBusy: (value: boolean) => void }) {
  const { t } = useTranslation("automation")
  const queryClient = useQueryClient()
  const sources = useQuery({ queryKey: queryKeys.automation.tokenSources, queryFn: loadTokenSources, staleTime: 0 })
  const [activeTab, setActiveTab] = useState("quick")
  const [draft, setDraft] = useState(newTokenAuthorization)
  const [grantId, setGrantId] = useState("")
  const [name, setName] = useState("")
  const [days, setDays] = useState(30)
  const [tempMinutes, setTempMinutes] = useState<number | null>(null)
  const [connections, setConnections] = useState(4)
  const servers = sources.data?.servers ?? []
  const scripts = sources.data?.scripts ?? []
  const grants = sources.data?.grants ?? []
  const grant = grants.find((item) => item.id === grantId)
  const purpose = t(`authorization.presets.${draft.preset}.name`)
  const automaticName = grant?.name ?? t("authorization.automaticName", { purpose, count: draft.serverIds.length })
  const tokenName = name.trim() || automaticName
  const nameTooLong = new TextEncoder().encode(tokenName).length > 100
  const issue = !sources.isSuccess || grant ? null : tokenAuthorizationIssue(draft, servers, scripts)
  const validConnections = Number.isInteger(connections) && connections >= 1 && connections <= 100
  const missingGrant = Boolean(grantId && !grant)
  const showWarning = nameTooLong || !!issue || missingGrant || (!grant && !validConnections)
  const canCreate = !showWarning && !busy && sources.isSuccess

  const handleDraftChange = (nextDraft: TokenAuthorizationDraft) => {
    setDraft(nextDraft)
    const highRisk =
      nextDraft.permissions.actions.includes("terminal.connect") ||
      nextDraft.permissions.actions.includes("files.delete") ||
      nextDraft.permissions.actions.includes("docker.manage")
    if (highRisk && tempMinutes === null && days > 7) {
      setDays(7)
    }
  }

  const expiryBadge =
    tempMinutes !== null
      ? tempMinutes < 60
        ? t("minutesOption", { count: tempMinutes })
        : t("hoursOption", { count: tempMinutes / 60 })
      : t("daysOption", { count: days })

  const permissionIssue = Boolean(issue && PERMISSION_TAB_ISSUES.has(issue))
  const quickIssue = nameTooLong || Boolean(issue && !PERMISSION_TAB_ISSUES.has(issue))
  const limitsIssue = missingGrant || (!grant && !validConnections)

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !sources.isSuccess) return
    if (quickIssue) {
      setActiveTab("quick")
      return
    }
    if (permissionIssue) {
      setActiveTab("permissions")
      return
    }
    if (limitsIssue) {
      setActiveTab("limits")
      return
    }
    setBusy(true)
    try {
      const durationMs = tempMinutes !== null ? tempMinutes * 60_000 : days * 86400000
      const expires = Math.min(Date.now() + durationMs, grant?.expires_at ? Date.parse(grant.expires_at) : Infinity)
      if (!Number.isFinite(expires) || expires <= Date.now()) {
        toast.error(t("missingGrant"))
        void sources.refetch()
        return
      }
      const result = await automationApi.createToken({
        name: tokenName,
        expires_at: new Date(expires).toISOString(),
        ...(grant ? { grant_id: grant.id } : { authorization: { name: tokenName, resources: tokenResources(draft), max_connections: connections } }),
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens })
      onCreated(result.token)
    } catch (error) {
      toast.error(getErrorMessage(error, t("createFailed")))
    } finally {
      setBusy(false)
    }
  }

  const footerStatus = nameTooLong
    ? t("authorization.nameTooLong")
    : missingGrant
      ? t("missingGrant")
      : issue
        ? t(`authorization.issues.${issue}`)
        : grant
          ? t("summaryGrant", { name: grant.name, days })
          : t("authorization.summary", { count: draft.serverIds.length, purpose, days })

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
      <FormDialogHeader
        icon={<KeyRound className="size-4" />}
        title={t("createTitle")}
        description={t("createDescription")}
      />

      <FormDialogTabs value={activeTab} onValueChange={setActiveTab}>
        <FormDialogTabList ariaLabel={t("createTitle")}>
          <FormDialogTabTrigger
            value="quick"
            icon={<Zap className="size-3.5" />}
            status={quickIssue ? "error" : !quickIssue && (grant || draft.serverIds.length > 0) ? "complete" : "none"}
            badge={!grant && draft.serverIds.length > 0 ? draft.serverIds.length : undefined}
            disabled={busy}
          >
            {t("dialogTabs.quick")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="permissions"
            icon={<ShieldCheck className="size-3.5" />}
            status={permissionIssue ? "error" : draft.preset === "custom" ? "configured" : "none"}
            badge={!grant ? draft.permissions.actions.length : undefined}
            disabled={busy || Boolean(grant)}
          >
            {t("dialogTabs.permissions")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="limits"
            icon={<Clock className="size-3.5" />}
            status={limitsIssue ? "error" : grant ? "configured" : "none"}
            badge={expiryBadge}
            disabled={busy}
          >
            {t("dialogTabs.limits")}
          </FormDialogTabTrigger>
        </FormDialogTabList>

        <FormDialogTabContent value="quick" disabled={busy}>
          {sources.isError && (
            <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-xs text-destructive">
              <span>{t("loadFailed")}</span>
              <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => void sources.refetch()}>
                {t("retry")}
              </Button>
            </div>
          )}

          {missingGrant && (
            <div role="alert" className="flex flex-wrap items-center gap-2 text-xs text-negative">
              {t("missingGrant")}
              <Button variant="outline" type="button" size="sm" onClick={() => setGrantId("")}>{t("useNewPermissions")}</Button>
            </div>
          )}

          <label className="block space-y-1.5 text-xs">
            <span className="font-medium text-foreground">{t("name")}</span>
            <Input
              maxLength={100}
              value={name}
              placeholder={automaticName}
              disabled={busy}
              className="h-9 bg-background text-sm"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={nameTooLong}
            />
          </label>

          {grant ? (
            <div className="flex items-center justify-between gap-2 rounded-md border bg-muted/35 px-3.5 py-2.5 text-xs">
              <span className="min-w-0 truncate font-medium">{t("grantSource", { name: grant.name })}</span>
              <Button type="button" variant="ghost" size="sm" className="h-7 shrink-0 text-xs" disabled={busy} onClick={() => setGrantId("")}>
                {t("useNewPermissions")}
              </Button>
            </div>
          ) : (
            <TokenQuickAuthorizationFields
              value={draft}
              servers={servers}
              loading={sources.isPending}
              disabled={busy || !sources.isSuccess}
              onChange={handleDraftChange}
              onOpenPermissionsTab={() => setActiveTab("permissions")}
            />
          )}
        </FormDialogTabContent>

        <FormDialogTabContent value="permissions" disabled={busy || !sources.isSuccess || Boolean(grant)}>
          <TokenDetailedPermissionsFields
            value={draft}
            scripts={scripts}
            disabled={busy || !sources.isSuccess}
            onChange={handleDraftChange}
          />
        </FormDialogTabContent>

        <FormDialogTabContent value="limits" disabled={busy}>
          <section className="space-y-2.5">
            <div className="flex items-center gap-1">
              <span className="text-xs font-medium text-foreground">{t("expiry")}</span>
              {grant?.expires_at && <FormDialogHint ariaLabel={t("expiryHelp")}>{t("expiryHelp")}</FormDialogHint>}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {tempExpiryMinutes.map((mins) => {
                const selected = tempMinutes === mins
                return (
                  <button
                    key={`m-${mins}`}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected}
                    onClick={() => setTempMinutes(mins)}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors",
                      selected
                        ? "border-primary bg-primary text-primary-foreground shadow-xs"
                        : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                    )}
                  >
                    {mins < 60 ? t("minutesOption", { count: mins }) : t("hoursOption", { count: mins / 60 })}
                  </button>
                )
              })}
              {expiryDays.map((value) => {
                const selected = tempMinutes === null && days === value
                return (
                  <button
                    key={value}
                    type="button"
                    disabled={busy}
                    aria-pressed={selected}
                    onClick={() => {
                      setTempMinutes(null)
                      setDays(value)
                    }}
                    className={cn(
                      "rounded-lg border px-3 py-1.5 text-xs font-medium tabular-nums transition-colors",
                      selected
                        ? "border-primary bg-primary text-primary-foreground shadow-xs"
                        : "bg-background text-muted-foreground hover:border-foreground/20 hover:text-foreground",
                    )}
                  >
                    {t("daysOption", { count: value })}
                  </button>
                )
              })}
            </div>
          </section>

          <section className="grid gap-4 border-t border-divider pt-4 sm:grid-cols-2">
            <label className="space-y-1.5 text-xs">
              <span className="font-medium text-foreground">{t("permissionSource")}</span>
              <Select
                value={grantId || "new"}
                disabled={busy || !grants.length}
                onValueChange={(value) => {
                  const next = value === "new" ? "" : value
                  setGrantId(next)
                  if (next && activeTab === "permissions") setActiveTab("limits")
                }}
              >
                <SelectTrigger className="h-9 w-full bg-background text-xs">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="new">{t("newPermissions")}</SelectItem>
                  {grants.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      {item.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </label>
            {!grant && (
              <label className="space-y-1.5 text-xs">
                <span className="font-medium text-foreground">{t("maxConnections")}</span>
                <Input
                  type="number"
                  min={1}
                  max={100}
                  value={connections}
                  disabled={busy}
                  className="h-9 bg-background text-xs tabular-nums"
                  onChange={(event) => setConnections(Number(event.target.value))}
                  aria-invalid={!validConnections}
                />
              </label>
            )}
          </section>
        </FormDialogTabContent>
      </FormDialogTabs>

      <FormDialogFooter
        status={footerStatus}
        statusTone={showWarning ? "caution" : "muted"}
        showStatusDot
      >
        <DialogClose asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {t("common:cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" size="sm" disabled={!canCreate}>
          {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
          {busy ? t("creating") : t("create")}
        </Button>
      </FormDialogFooter>
    </form>
  )
}

function TokenCreated({ token, onDone }: { token: string; onDone: () => void }) {
  const { t } = useTranslation("automation")
  return (
    <>
      <FormDialogHeader
        icon={
          <span className="flex size-8 items-center justify-center rounded-md bg-emerald-500/12 text-emerald-600 dark:text-emerald-400">
            <CheckCircle2 className="size-4" />
          </span>
        }
        title={t("createdTitle")}
        description={
          <span className="inline-flex items-center gap-1.5 text-amber-700 dark:text-amber-400">
            <TriangleAlert className="size-3.5 shrink-0" />
            <span>{t("createdDescription")}</span>
          </span>
        }
      />
      <FormDialogBody contentClassName="space-y-5">
        <TokenSecretView token={token} />
      </FormDialogBody>
      <FormDialogFooter className="bg-muted/20">
        <Button type="button" size="sm" onClick={onDone}>
          {t("done")}
        </Button>
      </FormDialogFooter>
    </>
  )
}

export function TokenSecretView({ token }: { token: string }) {
  const { t } = useTranslation("automation")
  const [revealed, setRevealed] = useState(false)
  return (
    <>
      <section className="space-y-1.5">
        <span className="text-xs font-medium text-muted-foreground">
          {t("secret.tokenValueLabel")}
        </span>
        <div className="flex items-center gap-2 rounded-md border bg-muted/40 py-2 pl-3.5 pr-2">
          <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground sm:text-sm">
            {revealed ? token : "••••••••••••••••"}
          </code>
          <Button size="sm" variant="ghost" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>{t(revealed ? "hide" : "reveal")}</Button>
          <CopyButton value={token} label={t("copyToken")} />
        </div>
      </section>
      <section className="space-y-2">
        <h3 className="text-sm font-medium">
          {t("createdNext")}
        </h3>
        <MCPConnection token={token} revealed={revealed} />
      </section>
    </>
  )
}
