import { useTranslation } from "react-i18next"
import { Plug } from "lucide-react"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import type { DesktopMCPClient } from "../adapters/desktop-mcp-api"
import { MCPClientSetupPanel } from "./mcp-client-setup"

export function MCPClientSetupDialog({
  client,
  allClients,
  executablePath,
  onClose,
}: {
  client: DesktopMCPClient | null
  allClients: DesktopMCPClient[]
  executablePath: string
  onClose: () => void
}) {
  const { t } = useTranslation("desktopMcp")

  return (
    <Dialog
      open={Boolean(client)}
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    >
      <DialogContent
        dismissOnEscape
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-2xl [--wails-draggable:no-drag]`}
      >
        {client ? (
          <>
            <FormDialogHeader
              icon={<Plug className="size-4" />}
              title={`${t("setup.title")} · ${client.name}`}
              description={t("setup.protocolNote")}
            />
            <FormDialogBody contentClassName="px-6 py-5">
              <MCPClientSetupPanel
                clients={allClients}
                executablePath={executablePath}
                initialApp={client.client_app ?? "codex"}
                initialClientId={client.id}
                compact
              />
            </FormDialogBody>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
