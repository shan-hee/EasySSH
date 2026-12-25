import { useState } from "react"
import { useQuery } from "@easyssh/app/providers/query-provider"
import { useTranslation } from "react-i18next"
import { AlertCircle, Check, Copy, Eye, EyeOff, KeyRound, Plug } from "lucide-react"
import { toast } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import { PageLoading } from "@easyssh/app/components/page-loading"
import { useCopyToClipboard } from "@easyssh/app/hooks/use-copy-to-clipboard"
import { queryKeys } from "@easyssh/app/lib/query-keys"
import { desktopMCPApi, type DesktopMCPClient } from "../adapters/desktop-mcp-api"
import { MCPClientSetupPanel } from "./mcp-client-setup"

export type ShownDesktopMCPCredential = {
  client: DesktopMCPClient
  rotatedCredential?: string
}

export function MCPClientCredentialDialog({
  shown,
  executablePath,
  onClose,
  onConfigure,
}: {
  shown: ShownDesktopMCPCredential | null
  executablePath: string
  onClose: () => void
  onConfigure: (client: DesktopMCPClient) => void
}) {
  return (
    <Dialog
      open={Boolean(shown)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        dismissOnEscape
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-2xl [--wails-draggable:no-drag]`}
      >
        {shown ? (
          <MCPClientCredentialBody
            key={shown.client.id + (shown.rotatedCredential ? ":rotated" : "")}
            shown={shown}
            executablePath={executablePath}
            onClose={onClose}
            onConfigure={onConfigure}
          />
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

function MCPClientCredentialBody({
  shown,
  executablePath,
  onClose,
  onConfigure,
}: {
  shown: ShownDesktopMCPCredential
  executablePath: string
  onClose: () => void
  onConfigure: (client: DesktopMCPClient) => void
}) {
  const { t } = useTranslation("desktopMcp")
  const [revealed, setRevealed] = useState(false)
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 2000 })

  const revealQuery = useQuery({
    queryKey: queryKeys.desktopMcp.clientSecret(shown.client.id),
    queryFn: () => desktopMCPApi.revealClientCredential(shown.client.id),
    enabled: !shown.rotatedCredential,
    staleTime: 0,
    gcTime: 0,
    retry: false,
  })

  const credential = shown.rotatedCredential ?? revealQuery.data?.credential

  return (
    <>
      <FormDialogHeader
        icon={<KeyRound className="size-4" />}
        title={shown.client.name}
        description={t("credentialDialog.description")}
      />

      <FormDialogBody contentClassName="space-y-5 px-6 py-5">
        {shown.rotatedCredential ? (
          <div className="rounded-md border border-caution/30 bg-caution/10 px-3.5 py-2.5 text-xs text-caution">
            {t("credentialDialog.rotatedBanner")}
          </div>
        ) : null}

        {credential ? (
          <>
            <section className="space-y-1.5">
              <span className="text-xs font-medium text-muted-foreground">
                {t("dialog.credentialLabel")}
              </span>
              <div className="flex items-center gap-2 rounded-md border border-divider bg-muted/35 py-2 pl-3 pr-2">
                <code className="min-w-0 flex-1 break-all font-mono text-xs text-foreground">
                  {revealed ? credential : "••••••••••••••••••••••••"}
                </code>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="h-7 gap-1 px-2 text-xs"
                  aria-pressed={revealed}
                  onClick={() => setRevealed((prev) => !prev)}
                >
                  {revealed ? <EyeOff className="size-3.5" /> : <Eye className="size-3.5" />}
                  {t(revealed ? "dialog.hide" : "dialog.reveal")}
                </Button>
                <Button
                  type="button"
                  size="icon-sm"
                  variant="ghost"
                  aria-label={t("dialog.copyCredential")}
                  title={t("dialog.copyCredential")}
                  onClick={() => {
                    void copyToClipboard(credential).catch(() =>
                      toast.error(t("setup.copyFailed")),
                    )
                  }}
                >
                  {isCopied ? (
                    <Check className="size-4 text-positive" />
                  ) : (
                    <Copy className="size-4" />
                  )}
                </Button>
              </div>
            </section>

            <MCPClientSetupPanel
              clients={[shown.client]}
              executablePath={executablePath}
              initialApp={shown.client.client_app ?? "codex"}
              initialClientId={shown.client.id}
              fixedClient
              compact
            />
          </>
        ) : revealQuery.isError ? (
          <div
            role="alert"
            className="flex items-center justify-between gap-2 rounded-md border border-destructive/25 bg-destructive/[0.06] px-3.5 py-3 text-xs text-destructive"
          >
            <span className="flex items-center gap-2">
              <AlertCircle className="size-4 shrink-0" />
              <span>{t("credentialDialog.loadFailed")}</span>
            </span>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void revealQuery.refetch()}
            >
              {t("service.retry")}
            </Button>
          </div>
        ) : (
          <PageLoading className="min-h-0 py-10" />
        )}
      </FormDialogBody>

      <FormDialogFooter>
        <Button
          type="button"
          size="sm"
          variant="outline"
          onClick={() => {
            onClose()
            onConfigure(shown.client)
          }}
        >
          <Plug className="size-3.5" />
          {t("credentialDialog.configureNow")}
        </Button>
      </FormDialogFooter>
    </>
  )
}
