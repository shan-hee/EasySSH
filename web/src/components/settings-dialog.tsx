import { lazy, Suspense, useCallback, useEffect, useState } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { useSidebar } from "@easyssh/app/components/ui/sidebar"
import { useTranslation } from "react-i18next"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS, FormDialogHeader } from "@easyssh/app/components/ui/form-dialog"
import { PageLoading } from "@easyssh/app/components/page-loading"
import { ResourceBoundary } from "@easyssh/app/components/resource-boundary"

const AccountSettingsContent = lazy(() => import("./account-settings-content"))

const sections = ["profile", "security", "notifications", "devices", "sync", "about"] as const
export type AccountSection = typeof sections[number]

// The mobile sidebar unmounts while closed; it cannot own a deep-linked dialog.
export function SettingsDialog() {
  const { t } = useTranslation("common")
  const { setOpenMobile } = useSidebar()
  const { pathname, search, hash } = useLocation()
  const navigate = useNavigate()
  const [section, setSection] = useState<AccountSection | null>(null)
  const open = useCallback((requested: unknown) => {
    setOpenMobile(false)
    setSection(sections.find(id => id === requested) ?? "profile")
  }, [setOpenMobile])

  useEffect(() => {
    const params = new URLSearchParams(search)
    const requested = params.get("account_settings")
    if (!requested) return
    if (requested === "sshKeys") {
      navigate("/dashboard/ssh-keys", { replace: true })
      return
    }
    if (sections.some(id => id === requested)) open(requested)
    params.delete("account_settings")
    navigate({ pathname, search: params.toString(), hash }, { replace: true })
  }, [hash, navigate, open, pathname, search])

  useEffect(() => {
    const handleOpen = (event: Event) => open(event instanceof CustomEvent ? event.detail?.section : null)
    window.addEventListener("easyssh:open-account-settings", handleOpen)
    return () => window.removeEventListener("easyssh:open-account-settings", handleOpen)
  }, [open])

  return (
    <Dialog open={section !== null} onOpenChange={value => { if (!value) setSection(null) }}>
      <DialogContent
        aria-describedby={undefined}
        onOpenAutoFocus={event => {
          event.preventDefault()
          if (event.target instanceof HTMLElement) event.target.focus({ preventScroll: true })
        }}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-3xl lg:max-w-4xl`}
      >
        <FormDialogHeader title={t("accountSettings")} />
        <ResourceBoundary renderError={(recovery) => (
          <div className="flex min-h-0 flex-1 items-center justify-center overflow-y-auto">{recovery}</div>
        )}>
          <Suspense fallback={<PageLoading className="min-h-0" />}>
            {section && <AccountSettingsContent active={section} onSelect={setSection} />}
          </Suspense>
        </ResourceBoundary>
      </DialogContent>
    </Dialog>
  )
}
