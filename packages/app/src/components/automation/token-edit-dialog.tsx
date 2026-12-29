import { useState, type FormEvent, type ReactNode } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { Clock, Loader2, Pencil, ShieldCheck, TriangleAlert, Zap } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogClose, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import { PageLoading } from "@/components/page-loading"
import { loadTokenSources } from "./create-token-dialog"
import { TokenLimitsFields, useTokenValidity, validTokenConnections } from "./token-limits-fields"
import {
  TokenDetailedPermissionsFields,
  TokenQuickAuthorizationFields,
} from "./token-authorization-editor"
import type { AccessToken } from "@/lib/api/automation"
import { grantsApi, type GrantDetail } from "@/lib/api/grants"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import type { Script } from "@/lib/script-types"
import type { Server } from "@/lib/server-types"
import { draftFromGrant, tokenAuthorizationIssue, tokenResources } from "@/lib/token-authorization"

const PERMISSION_TAB_ISSUES = new Set([
  "selectPermissions",
  "selectScripts",
  "scriptChanged",
  "invalidParameters",
])

export function TokenEditDialog({ token, onClose }: { token: AccessToken | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open={!!token} onOpenChange={open => { if (!open && !busy) onClose() }}>
      <DialogContent
        showCloseButton={!busy}
        dismissOnEscape={!busy}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(40rem,calc(100dvh-2rem))] sm:max-w-2xl`}
      >
        {token && <TokenEdit key={token.id} token={token} busy={busy} setBusy={setBusy} onDone={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

function TokenEdit({ token, onDone, busy, setBusy }: { token: AccessToken; onDone: () => void; busy: boolean; setBusy: (value: boolean) => void }) {
  const { t } = useTranslation("automation")
  const detail = useQuery({ queryKey: queryKeys.automation.grant(token.grant_id), queryFn: () => grantsApi.detail(token.grant_id), staleTime: 0 })
  const sources = useQuery({ queryKey: queryKeys.automation.tokenSources, queryFn: loadTokenSources, staleTime: 0 })
  const header = (
    <FormDialogHeader
      icon={<Pencil className="size-4" />}
      title={t("edit.title", { name: token.name })}
      description={t("edit.description")}
    />
  )
  if (detail.isSuccess && sources.isSuccess) {
    return (
      <TokenEditForm
        start={token.starts_at ?? token.created_at}
        header={header}
        busy={busy}
        setBusy={setBusy}
        detail={detail.data}
        servers={sources.data.servers}
        scripts={sources.data.scripts}
        onDone={onDone}
      />
    )
  }
  return (
    <>
      {header}
      <div className="px-6 py-5">
        {detail.isError || sources.isError ? (
          <div role="alert" className="flex items-center justify-between gap-2 rounded-md border border-destructive/30 bg-destructive/[0.06] px-3.5 py-2.5 text-xs text-destructive">
            <span>{t("loadFailed")}</span>
            <Button type="button" variant="outline" size="sm" className="h-7 text-xs" onClick={() => void Promise.all([detail.refetch(), sources.refetch()])}>
              {t("retry")}
            </Button>
          </div>
        ) : (
          <PageLoading className="min-h-0 py-10" />
        )}
      </div>
    </>
  )
}

function TokenEditForm({
  busy,
  setBusy,
  header,
  start,
  detail,
  servers,
  scripts,
  onDone,
}: {
  busy: boolean
  setBusy: (value: boolean) => void
  header: ReactNode
  start: string
  detail: GrantDetail
  servers: Server[]
  scripts: Script[]
  onDone: () => void
}) {
  const { t } = useTranslation("automation")
  const queryClient = useQueryClient()
  const [activeTab, setActiveTab] = useState("quick")
  // Refetches must not pair edits from an old snapshot with a newer version.
  // Keep the version that produced the form so concurrent edits are rejected.
  const [baseline] = useState(detail)
  const { grant } = baseline
  const [{ draft: initial, uniform }] = useState(() => draftFromGrant(baseline))
  const [draft, setDraft] = useState(initial)
  const [name, setName] = useState(grant.name)
  const validity = useTokenValidity({ existing: { start, end: grant.expires_at } })
  const [connections, setConnections] = useState(grant.max_connections)
  const tokenName = name.trim()
  const nameInvalid = !tokenName || new TextEncoder().encode(tokenName).length > 100
  const issue = tokenAuthorizationIssue(draft, servers, scripts)
  const validConnections = validTokenConnections(connections)
  const limitsIssue = validity.preview.error ?? (!validConnections ? t("invalidConnections") : undefined)
  const canSave = !busy && !issue && !nameInvalid && !limitsIssue

  const permissionIssue = Boolean(issue && PERMISSION_TAB_ISSUES.has(issue))
  const quickIssue = nameInvalid || Boolean(issue && !PERMISSION_TAB_ISSUES.has(issue))

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (busy) return
    if (quickIssue) {
      setActiveTab("quick")
      return
    }
    if (permissionIssue) {
      setActiveTab("permissions")
      return
    }
    const { expires, error } = validity.resolve(Date.now())
    if (error || limitsIssue) {
      if (error && !limitsIssue) toast.error(error)
      setActiveTab("limits")
      return
    }
    setBusy(true)
    try {
      // An update replaces the whole grant, so unchanged quotas are sent back as they are.
      await grantsApi.update(grant.id, grant.version, {
        name: tokenName,
        resources: tokenResources(draft),
        context_scopes: draft.contextScopes,
        expires_at: validity.choice === "keep" ? grant.expires_at : expires === null ? null : new Date(expires).toISOString(),
        long_lived: expires === null,
        max_sessions: grant.max_sessions,
        max_connections: connections,
        upload_limit: grant.upload_limit,
        download_limit: grant.download_limit,
        ai_request_limit: grant.ai_request_limit,
      })
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens }),
        queryClient.invalidateQueries({ queryKey: queryKeys.automation.grant(grant.id) }),
      ])
      toast.success(t("edit.saved"))
      onDone()
    } catch (error) {
      toast.error(getErrorMessage(error, t("edit.saveFailed")))
    } finally {
      setBusy(false)
    }
  }

  const footerStatus = nameInvalid
    ? t(tokenName ? "authorization.nameTooLong" : "edit.nameRequired")
    : issue
      ? t(`authorization.issues.${issue}`)
      : limitsIssue ?? t("edit.effect")

  return (
    <form onSubmit={(event) => void submit(event)} className="flex min-h-0 flex-1 flex-col">
      {header}

      <FormDialogTabs value={activeTab} onValueChange={setActiveTab}>
        <FormDialogTabList ariaLabel={t("edit.title", { name: grant.name })}>
          <FormDialogTabTrigger
            value="quick"
            icon={<Zap className="size-3.5" />}
            status={quickIssue ? "error" : "complete"}
            disabled={busy}
          >
            {t("dialogTabs.quick")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="permissions"
            icon={<ShieldCheck className="size-3.5" />}
            status={permissionIssue ? "error" : draft.preset === "custom" ? "configured" : "none"}
            disabled={busy}
          >
            {t("dialogTabs.permissions")}
          </FormDialogTabTrigger>
          <FormDialogTabTrigger
            value="limits"
            icon={<Clock className="size-3.5" />}
            status={limitsIssue ? "error" : validity.changed || connections !== grant.max_connections ? "configured" : "none"}
            badge={validity.label}
            disabled={busy}
          >
            {t("dialogTabs.limits")}
          </FormDialogTabTrigger>
        </FormDialogTabList>

        <FormDialogTabContent value="quick" disabled={busy}>
          {!uniform && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="leading-5">{t("edit.nonUniform")}</p>
            </div>
          )}

          <label className="block space-y-1.5 text-xs">
            <span className="block font-medium">{t("name")}</span>
            <Input
              maxLength={100}
              value={name}
              disabled={busy}
              className="h-9 bg-background text-sm"
              onChange={(event) => setName(event.target.value)}
              aria-invalid={nameInvalid}
            />
          </label>

          <TokenQuickAuthorizationFields
            value={draft}
            servers={servers}
            loading={false}
            disabled={busy}
            onChange={setDraft}
            onOpenPermissionsTab={() => setActiveTab("permissions")}
          />
        </FormDialogTabContent>

        <FormDialogTabContent value="permissions" disabled={busy}>
          <TokenDetailedPermissionsFields
            value={draft}
            scripts={scripts}
            disabled={busy}
            onChange={setDraft}
          />
        </FormDialogTabContent>

        <FormDialogTabContent value="limits" disabled={busy}>
          <TokenLimitsFields
            validity={validity}
            connections={connections}
            onConnectionsChange={setConnections}
          />
        </FormDialogTabContent>
      </FormDialogTabs>

      <FormDialogFooter
        status={footerStatus}
        statusTone={nameInvalid || issue || limitsIssue ? "caution" : "muted"}
        showStatusDot
      >
        <DialogClose asChild>
          <Button type="button" variant="outline" size="sm" disabled={busy}>
            {t("common:cancel")}
          </Button>
        </DialogClose>
        <Button type="submit" size="sm" disabled={!canSave}>
          {busy ? <Loader2 className="size-3.5 animate-spin" /> : null}
          {busy ? t("edit.saving") : t("edit.save")}
        </Button>
      </FormDialogFooter>
    </form>
  )
}
