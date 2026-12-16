
import { AlertDialog, AlertDialogContent, AlertDialogTitle, AlertDialogDescription, AlertDialogCancel } from "@/components/ui/alert-dialog"
import { Loader2, ShieldAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { formatHostPort } from "@/lib/server-utils"
import type { TerminalHostKeyPrompt } from "@/lib/websocket-terminal"

export interface TerminalHostKeyDialogProps {
  prompt: TerminalHostKeyPrompt | null
  isTrusting: boolean
  labels: {
    title: string
    description: string
    expected: string
    received: string
    risk: string
    cancel: string
    trust: string
    trusting: string
  }
  onCancel: () => void
  onTrust: () => void
}

export function TerminalHostKeyDialog({
  prompt,
  isTrusting,
  labels,
  onCancel,
  onTrust,
}: TerminalHostKeyDialogProps) {
  return (
    <AlertDialog open={!!prompt} onOpenChange={open => { if (!open && !isTrusting) onCancel() }}>
      <AlertDialogContent
        overlayClassName="z-[100] bg-black/60 backdrop-blur-sm"
        containerClassName="z-[100]"
        className="max-h-[calc(100dvh-2rem)] gap-0 overflow-y-auto bg-popover p-5 text-popover-foreground shadow-lg sm:max-w-xl"
      >
        <div className="flex items-start gap-3">
          <div className="mt-0.5 shrink-0 text-negative">
            <ShieldAlert className="size-5" />
          </div>
          <div className="min-w-0 flex-1">
            <AlertDialogTitle className="text-base font-semibold text-foreground">
              {labels.title}
            </AlertDialogTitle>
            <AlertDialogDescription className="mt-1 text-sm text-muted-foreground">
              {labels.description}
            </AlertDialogDescription>
          </div>
        </div>

        <div className="mt-4 space-y-3 text-sm">
          <div className="rounded-md border border-border bg-muted/60 p-3">
            <div className="mb-3 break-all font-mono text-sm font-medium text-foreground">
              {prompt && formatHostPort(prompt.host, prompt.port)}
            </div>
            <div className="grid gap-3">
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  {labels.expected}
                </div>
                <div className="break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground">
                  {prompt?.expected_key}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {prompt?.expected_key_type}
                </div>
              </div>
              <div>
                <div className="mb-1 text-xs font-medium text-muted-foreground">
                  {labels.received}
                </div>
                <div className="break-all rounded-md border border-border bg-background px-3 py-2 font-mono text-xs text-foreground">
                  {prompt?.received_key}
                </div>
                <div className="mt-1 text-xs text-muted-foreground">
                  {prompt?.received_key_type}
                </div>
              </div>
            </div>
          </div>

          <p className="text-sm leading-relaxed text-negative">
            {labels.risk}
          </p>
        </div>

        <div className="mt-5 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <AlertDialogCancel asChild>
            <Button type="button" variant="outline" disabled={isTrusting}>
              {labels.cancel}
            </Button>
          </AlertDialogCancel>
          <Button
            type="button"
            variant="destructive"
            onClick={onTrust}
            disabled={isTrusting}
          >
            {isTrusting ? (
              <>
                <Loader2 className="mr-2 size-4 animate-spin" />
                {labels.trusting}
              </>
            ) : (
              labels.trust
            )}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  )
}
