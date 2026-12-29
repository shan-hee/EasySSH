import { useId, useState, type FormEvent } from "react"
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
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import { CopyButton, MCPConnection } from "./mcp-connection"
import { DAY_MS, TokenLimitsFields, useTokenValidity, validTokenConnections } from "./token-limits-fields"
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
  return (
    <Dialog open={open} onOpenChange={value => { if (!busy) onOpenChange(value) }}>
      <DialogContent
        showCloseButton={!busy}
        dismissOnEscape={!busy}
        onExitComplete={() => setSecret("")}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(40rem,calc(100dvh-2rem))] sm:max-w-2xl`}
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
  const sourceId = useId()
  const [connections, setConnections] = useState(4)
  const servers = sources.data?.servers ?? []
  const scripts = sources.data?.scripts ?? []
  const grants = sources.data?.grants ?? []
  const grant = grants.find((item) => item.id === grantId)
  const validity = useTokenValidity({ grantExpiry: grant?.expires_at })
  const purpose = t(`authorization.presets.${draft.preset}.name`)
  const automaticName = grant?.name ?? t("authorization.automaticName", { purpose, count: draft.serverIds.length })
  const tokenName = name.trim() || automaticName
  const nameTooLong = new TextEncoder().encode(tokenName).length > 100
  const issue = !sources.isSuccess || grantId ? null : tokenAuthorizationIssue(draft, servers, scripts)
  const validConnections = validTokenConnections(connections)
  const missingGrant = Boolean(grantId && !grant)
  const permissionIssue = Boolean(issue && PERMISSION_TAB_ISSUES.has(issue))
  const needsServers = issue === "selectServers"
  const quickError = nameTooLong || missingGrant || Boolean(issue && !permissionIssue && !needsServers)
  const quickReady = !quickError && (Boolean(grant) || draft.serverIds.length > 0)
  const limitsIssue = !!validity.preview.error || (!grant && !validConnections)
  const limitsChanged = validity.changed || (!grant && connections !== 4)
  const canCreate = sources.isSuccess && !busy && quickReady && !permissionIssue && !limitsIssue
  const showSource = grants.length > 0 || missingGrant

  const handleDraftChange = (nextDraft: TokenAuthorizationDraft) => {
    setDraft(nextDraft)
    const highRisk =
      nextDraft.permissions.actions.includes("terminal.connect") ||
      nextDraft.permissions.actions.includes("files.delete") ||
      nextDraft.permissions.actions.includes("docker.manage")
    if (highRisk && typeof validity.choice === "number" && validity.choice > 7 * DAY_MS) {
      validity.setChoice(7 * DAY_MS)
    }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy || !sources.isSuccess) return
    if (quickError || needsServers) {
      setActiveTab("quick")
      return
    }
    if (permissionIssue) {
      setActiveTab("permissions")
      return
    }
    const now = Date.now()
    const { starts, expires, error } = validity.resolve(now)
    if (error || limitsIssue) {
      setActiveTab("limits")
      if (error && !validity.preview.error) toast.error(error)
      if (grant?.expires_at && Date.parse(grant.expires_at) <= now) void sources.refetch()
      return
    }
    setBusy(true)
    try {
      const result = await automationApi.createToken({
        name: tokenName,
        starts_at: starts > now ? new Date(starts).toISOString() : null,
        expires_at: expires === null ? null : new Date(expires).toISOString(),
        long_lived: expires === null,
        ...(grant
          ? { grant_id: grant.id }
          : {
              authorization: {
                name: tokenName,
                resources: tokenResources(draft),
                context_scopes: draft.contextScopes,
                max_connections: connections,
              },
            }),
      })
      void queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens })
      onCreated(result.token)
    } catch (error) {
      toast.error(getErrorMessage(error, t("createFailed")))
    } finally {
      setBusy(false)
    }
  }

  const showIssue = issue && !(activeTab === "quick" && (needsServers || issue === "selectScripts"))
  const footerStatus = nameTooLong
    ? t("authorization.nameTooLong")
    : missingGrant
      ? t("missingGrant")
      : limitsIssue
        ? validity.preview.error ?? t("invalidConnections")
        : showIssue
          ? t(`authorization.issues.${issue}`)
          : undefined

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
            status={quickError ? "error" : quickReady ? "complete" : "none"}
            disabled={busy}
          >
            {t("dialogTabs.quick")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="permissions"
            icon={<ShieldCheck className="size-3.5" />}
            status={
              permissionIssue
                ? "error"
                : !grantId && (draft.preset === "custom" || draft.contextScopes.group || draft.contextScopes.global)
                  ? "configured"
                  : "none"
            }
            disabled={busy || Boolean(grantId)}
          >
            {t("dialogTabs.permissions")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="limits"
            icon={<Clock className="size-3.5" />}
            status={limitsIssue ? "error" : limitsChanged ? "configured" : "none"}
            badge={validity.label}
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

          <div className={cn("grid gap-3", showSource && "sm:grid-cols-2")}>
            <label className="block min-w-0 space-y-1.5 text-xs">
              <span className="block font-medium">{t("name")}</span>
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
            {showSource && (
              <div className="min-w-0 space-y-1.5">
                <label htmlFor={sourceId} className="block text-xs font-medium">{t("permissionSource")}</label>
                <Select
                  value={grantId || "new"}
                  disabled={busy || !sources.isSuccess}
                  onValueChange={(value) => {
                    setGrantId(value === "new" ? "" : value)
                    if (validity.choice === "long" && grants.find(item => item.id === value)?.expires_at) {
                      validity.setChoice(30 * DAY_MS)
                    }
                  }}
                >
                  <SelectTrigger id={sourceId} aria-invalid={missingGrant} className="h-9 w-full bg-background text-sm">
                    <SelectValue>{grant?.name ?? (missingGrant ? "—" : t("newPermissions"))}</SelectValue>
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="new">{t("newPermissions")}</SelectItem>
                    {grants.map((item) => (
                      <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </div>

          {!grantId && (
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

        <FormDialogTabContent value="permissions" disabled={busy || !sources.isSuccess || Boolean(grantId)}>
          <TokenDetailedPermissionsFields
            value={draft}
            scripts={scripts}
            disabled={busy || !sources.isSuccess}
            onChange={handleDraftChange}
          />
        </FormDialogTabContent>

        <FormDialogTabContent value="limits" disabled={busy}>
          <TokenLimitsFields
            validity={validity}
            connections={grant ? undefined : connections}
            onConnectionsChange={setConnections}
          />
        </FormDialogTabContent>
      </FormDialogTabs>

      <FormDialogFooter status={footerStatus} statusTone="negative">
        <DialogClose asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {t("common:cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" size="sm" disabled={!canCreate}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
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
        icon={<CheckCircle2 className="size-4 text-positive" />}
        title={t("createdTitle")}
        showDescription
        description={
          <span className="inline-flex items-center gap-1.5 text-caution">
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
