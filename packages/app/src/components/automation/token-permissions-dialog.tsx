import { useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { AlertTriangle, BookOpen, Pencil, Server as ServerIcon, Shield } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS, FormDialogBody, FormDialogFooter, FormDialogHeader } from "@/components/ui/form-dialog"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { useActionLabel } from "./token-permission-fields"
import type { AccessToken } from "@/lib/api/automation"
import { formatHostPort } from "@/lib/server-utils"
import { grantsApi, reviewGrantTarget, type AccessResource } from "@/lib/api/grants"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { PageLoading } from "@/components/page-loading"
import { cn } from "@/lib/utils"

export function TokenPermissionsDialog({
  token,
  onClose,
  onEdit,
}: {
  token: AccessToken | null
  onClose: () => void
  onEdit?: (token: AccessToken) => void
}) {
  return (
    <Dialog open={!!token} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-xl`}>
        {token && (
          <TokenPermissions
            token={token}
            onEdit={
              onEdit && (token.active || token.scheduled) && token.editable
                ? () => {
                    onClose()
                    onEdit(token)
                  }
                : undefined
            }
          />
        )}
      </DialogContent>
    </Dialog>
  )
}

function TokenPermissions({ token, onEdit }: { token: AccessToken; onEdit?: () => void }) {
  const { t } = useTranslation("automation")
  const actionLabel = useActionLabel()
  const queryClient = useQueryClient()
  const { confirm, confirmDialog } = useConfirmDialog()
  const [busy, setBusy] = useState(false)
  const detail = useQuery({
    queryKey: queryKeys.automation.grant(token.grant_id),
    queryFn: () => grantsApi.detail(token.grant_id),
    staleTime: 0,
  })
  const grant = detail.data

  // A paused resource changed its connection target after the grant; the owner
  // re-approves the current target before the token may reach it again.
  const review = async (resource: AccessResource) => {
    setBusy(true)
    try {
      const target = await reviewGrantTarget(resource)
      if (!(await confirm({ title: t("reviewTarget"), description: t("confirmTarget", { target: target.summary.split("\n").join("; ") }) }))) {
        return
      }
      await grantsApi.confirm(token.grant_id, resource.id, target.revision)
      await Promise.all([detail.refetch(), queryClient.invalidateQueries({ queryKey: queryKeys.automation.tokens })])
    } catch (error) {
      toast.error(getErrorMessage(error, t("operationFailed")))
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <FormDialogHeader
        icon={<Shield className="size-4" />}
        title={token.name}
        description={token.editable ? t("permissionsHelp") : t("permissionsHelpShared", { name: token.grant_name })}
        badge={
          <span
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full border px-2 py-0.5 text-xs font-medium",
              token.active
                ? "border-emerald-500/20 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400"
                : "border-border bg-muted text-muted-foreground",
            )}
          >
            <span className={cn("size-1.5 rounded-full", token.active ? "bg-emerald-500" : "bg-muted-foreground/60")} />
            {t(token.active ? "status.active" : token.scheduled ? "status.scheduled" : token.revoked_at ? "status.revoked" : "status.inactive")}
          </span>
        }
      />

      <FormDialogBody contentClassName="space-y-3">
        {detail.isPending && <PageLoading className="min-h-0 py-10" />}
        {detail.isError && <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-negative">
          {t("loadFailed")}<Button variant="outline" size="sm" disabled={detail.isFetching} onClick={() => void detail.refetch()}>{t("retry")}</Button>
        </div>}
        {grant && (
          <div className="space-y-2 border-b pb-3">
            <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
              <BookOpen className="size-3.5" />
              <span>{t("fineGrained.contextScopesTitle")}</span>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {(["server", "group", "global"] as const)
                .filter((scope) => grant.grant.context_scopes?.[scope])
                .map((scope) => (
                  <Badge key={scope} variant="secondary" className="rounded-md bg-background/85 font-normal">
                    {t(`opsContext.scopes.${scope}`)}
                  </Badge>
                ))}
            </div>
          </div>
        )}
        {grant?.resources.map((resource) => {
          const scripts = grant.scripts.filter((script) => script.server_id === resource.id).length
          return (
            <div
              key={resource.id}
              className={cn(
                "space-y-2.5 border-b py-3 text-sm",
                resource.paused && "border-amber-500/35 bg-amber-500/[0.05]",
              )}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-2.5">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-background border text-muted-foreground">
                    <ServerIcon className="size-3.5" />
                  </span>
                  <div className="min-w-0">
                    <p className="truncate font-medium text-foreground">{resource.name}</p>
                    <p className="truncate font-mono text-xs text-muted-foreground">
                      {resource.username}@{formatHostPort(resource.host, resource.port)}
                    </p>
                  </div>
                </div>
                {resource.paused && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="h-7 shrink-0 gap-1 border-amber-500/40 text-xs text-amber-800 hover:bg-amber-500/10 dark:text-amber-300"
                    disabled={busy || !!grant.grant.revoked_at}
                    onClick={() => void review(resource)}
                  >
                    <AlertTriangle className="size-3" />
                    {t("reviewTarget")}
                  </Button>
                )}
              </div>
              <div className="flex flex-wrap gap-1.5">
                {resource.actions.map((action) => (
                  <Badge key={action} variant="secondary" className="rounded-md bg-background/85 font-normal">
                    {actionLabel(action)}
                  </Badge>
                ))}
                {scripts > 0 && (
                  <Badge variant="outline" className="rounded-md font-normal">
                    {t("scriptCount", { count: scripts })}
                  </Badge>
                )}
              </div>
            </div>
          )
        })}
      </FormDialogBody>

      {onEdit ? (
        <FormDialogFooter className="bg-muted/20">
          <Button type="button" size="sm" variant="outline" onClick={onEdit}>
            <Pencil className="mr-1.5 size-3.5" />
            {t("editPermissions")}
          </Button>
        </FormDialogFooter>
      ) : null}

      {confirmDialog}
    </>
  )
}
