import { useState } from "react"
import { FormDialogHint } from "@easyssh/app/components/ui/form-dialog"
import { useTranslation } from "react-i18next"
import { useClientAuth } from "@easyssh/app/components/client-auth-provider"
import { Switch } from "@easyssh/app/components/ui/switch"
import { SettingsSection } from "@easyssh/app/components/settings/settings-section"
import { ownerApi, type OwnerNotificationsInput } from "../../lib/api/owner"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"

const options = [
  { field: "notify_email_login", label: "notificationsEmailLoginLabel", description: "notificationsEmailLoginDescription" },
  { field: "notify_new_device", label: "notificationsNewDeviceLabel" },
  { field: "notify_new_location", label: "notificationsNewLocationLabel" },
  { field: "notify_task_in_app", label: "notificationsTaskInAppLabel" },
  { field: "notify_task_success", label: "notificationsTaskSuccessLabel", description: "notificationsTaskSuccessDescription" },
  { field: "notify_task_failure", label: "notificationsTaskFailureLabel" },
  { field: "notify_task_partial", label: "notificationsTaskPartialLabel" },
  { field: "notify_task_external", label: "notificationsTaskExternalLabel", description: "notificationsTaskExternalDescription" },
] as const

export function AccountNotifications() {
  const { t } = useTranslation("accountSettings")
  const { user, refreshUser } = useClientAuth()
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const update = async (field: keyof OwnerNotificationsInput, value: boolean) => {
    if (busy) return
    setBusy(true); setError("")
    try {
      await ownerApi.updateNotifications({ [field]: value })
      await refreshUser()
    } catch (error) { setError(getErrorMessage(error, t("notificationsUpdateFailed"))) }
    finally { setBusy(false) }
  }
  const groups = [
    { title: t("notificationsSecurityTitle"), items: options.filter(item => !item.field.startsWith("notify_task_")) },
    { title: t("notificationsTaskTitle"), items: options.filter(item => item.field.startsWith("notify_task_")) },
  ]
  return (
    <div className="space-y-6" aria-busy={busy}>
      {error && <p role="alert" className="text-sm text-negative">{error}</p>}
      {groups.map(group => (
        <SettingsSection key={group.title} title={group.title}>
          <div className="divide-y divide-divider">
            {group.items.map(option => (
              <div className="flex items-center justify-between gap-4 py-3" key={option.field}>
                <div className="flex min-w-0 items-center gap-1">
                  <label className="text-sm font-medium" htmlFor={`notification-${option.field}`}>{t(option.label)}</label>
                  {"description" in option && <FormDialogHint ariaLabel={t(option.description)}>{t(option.description)}</FormDialogHint>}
                </div>
                <Switch id={`notification-${option.field}`} checked={user?.[option.field] ?? (option.field !== "notify_task_external")}
                  disabled={busy || !user} onCheckedChange={value => void update(option.field, value)} />
              </div>
            ))}
          </div>
        </SettingsSection>
      ))}
    </div>
  )
}
