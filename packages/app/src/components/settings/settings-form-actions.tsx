import { Loader2, Save, X } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

interface SettingsFormActionsProps {
  visible: boolean
  isSaving: boolean
  onReset: () => void
  onSave: () => void | Promise<void>
}

export function SettingsFormActions({
  visible,
  isSaving,
  onReset,
  onSave,
}: SettingsFormActionsProps) {
  const { t } = useTranslation("common")

  if (!visible) return null

  return (
    <div className="flex items-center gap-2" aria-busy={isSaving}>
      <Button type="button" size="sm" variant="outline" onClick={onReset} disabled={isSaving}>
        <X />
        {t("cancel")}
      </Button>
      <Button type="button" size="sm" onClick={() => void onSave()} disabled={isSaving}>
        {isSaving ? <Loader2 className="animate-spin" /> : <Save />}
        {isSaving ? t("saving") : t("save")}
      </Button>
    </div>
  )
}
