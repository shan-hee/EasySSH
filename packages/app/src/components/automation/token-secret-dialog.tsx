import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { AlertCircle, KeyRound } from "lucide-react"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS, FormDialogBody, FormDialogHeader } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { PageLoading } from "@/components/page-loading"
import { TokenSecretView } from "./create-token-dialog"
import { automationApi, type AccessToken } from "@/lib/api/automation"
import { queryKeys } from "@/lib/query-keys"

// value is set right after a rotation; otherwise the token is fetched on open.
export type ShownToken = { token: AccessToken; value?: string }

export function TokenSecretDialog({ shown, onClose }: { shown: ShownToken | null; onClose: () => void }) {
  return (
    <Dialog open={!!shown} onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-2xl`}>
        {shown && <TokenSecret key={shown.token.id} {...shown} />}
      </DialogContent>
    </Dialog>
  )
}

function TokenSecret({ token, value }: ShownToken) {
  const { t } = useTranslation("automation")
  // gcTime 0 drops the secret from the query cache once the dialog closes.
  const reveal = useQuery({
    queryKey: queryKeys.automation.tokenSecret(token.id),
    queryFn: () => automationApi.revealToken(token.id),
    enabled: !value && token.viewable,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })
  const secret = value ?? reveal.data?.token

  return (
    <>
      <FormDialogHeader icon={<KeyRound className="size-4" />} title={token.name} description={t("secret.description")} />
      <FormDialogBody contentClassName="space-y-5">
        {secret ? (
          <TokenSecretView token={secret} />
        ) : !token.viewable ? (
          <div className="flex items-start gap-2.5 rounded-md border bg-muted/30 px-4 py-3.5 text-xs leading-5 text-muted-foreground">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p>{t("secret.notStored")}</p>
          </div>
        ) : reveal.isError ? (
          <div role="alert" className="flex items-start gap-2.5 rounded-md border border-destructive/25 bg-destructive/[0.06] px-4 py-3.5 text-xs text-destructive">
            <AlertCircle className="mt-0.5 size-4 shrink-0" />
            <p>{t("secret.loadFailed")}</p>
            <Button size="sm" variant="outline" disabled={reveal.isFetching} onClick={() => void reveal.refetch()}>{t("retry")}</Button>
          </div>
        ) : (
          <PageLoading className="min-h-0 py-10" />
        )}
      </FormDialogBody>
    </>
  )
}
