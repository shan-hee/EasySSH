import { Loader2, RotateCcw, Save } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"

interface SettingsFormActionsProps {
  visible: boolean
  compact?: boolean
  isSaving: boolean
  onReset: () => void
  onSave: () => void | Promise<void>
}

export function SettingsFormActions({
  visible,
  compact,
  isSaving,
  onReset,
  onSave,
}: SettingsFormActionsProps) {
  const { t } = useTranslation("common")
  const { t: settings } = useTranslation("settingsMain")
  const labelClass = compact ? "max-[34rem]:sr-only" : undefined

  if (!visible) return null

  return (
    <div className="flex shrink-0 items-center gap-1.5" aria-busy={isSaving}>
      <Button type="button" size="sm" variant="outline" className={cn(compact && "max-[34rem]:w-8 max-[34rem]:has-[>svg]:px-0")}
        onClick={onReset} disabled={isSaving} title={settings("resetChanges")}>
        <RotateCcw />
        <span className={labelClass}>{settings("resetChanges")}</span>
      </Button>
      <Button type="button" size="sm" className={cn(compact && "max-[34rem]:w-8 max-[34rem]:has-[>svg]:px-0")}
        onClick={() => void onSave()} disabled={isSaving} title={t(isSaving ? "saving" : "save")} aria-label={t(isSaving ? "saving" : "save")}>
        {isSaving ? <Loader2 className="animate-spin" /> : <Save />}
        <span className={labelClass}>{t("save")}</span>
      </Button>
    </div>
  )
}
