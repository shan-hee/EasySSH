import { useTranslation } from "react-i18next"
import { Plug } from "lucide-react"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@easyssh/app/components/ui/dialog"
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
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl [--wails-draggable:no-drag]"
      >
        {client ? (
          <>
            <DialogHeader className="shrink-0 border-b border-divider px-6 py-4 pr-12">
              <div className="flex items-start gap-3">
                <Plug className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <div className="min-w-0 flex-1 text-left">
                  <DialogTitle className="truncate text-base">
                    {t("setup.title")} · {client.name}
                  </DialogTitle>
                  <DialogDescription className="mt-0.5 text-xs">
                    {t("setup.protocolNote")}
                  </DialogDescription>
                </div>
              </div>
            </DialogHeader>
            <ListScroll className="flex-1" contentClassName="px-6 py-5">
              <MCPClientSetupPanel
                clients={allClients}
                executablePath={executablePath}
                initialApp={client.client_app ?? "codex"}
                initialClientId={client.id}
                compact
              />
            </ListScroll>
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
