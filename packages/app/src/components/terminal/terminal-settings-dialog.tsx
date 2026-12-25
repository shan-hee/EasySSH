import { lazy, Suspense, useRef } from "react"
import { useTranslation } from "react-i18next"
import { Settings } from "lucide-react"

import { Dialog, DialogContent, DialogDescription } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS, FormDialogHeader } from "@/components/ui/form-dialog"
import { PageLoading } from "@/components/page-loading"
import { ResourceBoundary } from "@/components/resource-boundary"
import type { TerminalSettingsContentProps } from "./terminal-settings-content"

const TerminalSettingsContent = lazy(() => import("./terminal-settings-content").then(
  (module) => ({ default: module.TerminalSettingsContent }),
))

export function TerminalSettingsDialog(props: TerminalSettingsContentProps) {
  const { t } = useTranslation("terminal")
  const { t: tCommon } = useTranslation("common")
  const titleRef = useRef<HTMLHeadingElement>(null)

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        dismissOnEscape
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[720px] sm:max-w-3xl`}
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          titleRef.current?.focus()
        }}
      >
        <FormDialogHeader
          icon={<Settings className="size-4" />}
          title={t("ariaSettings")}
          titleRef={titleRef}
        />
        <ResourceBoundary renderError={(recovery) => (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">
            <DialogDescription asChild>{recovery}</DialogDescription>
          </div>
        )}>
          <Suspense fallback={
            <>
              <DialogDescription className="sr-only">{tCommon("loading")}</DialogDescription>
              <PageLoading className="min-h-0" />
            </>
          }>
            <TerminalSettingsContent {...props} />
          </Suspense>
        </ResourceBoundary>
      </DialogContent>
    </Dialog>
  )
}
