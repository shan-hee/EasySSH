import { useId } from "react"
import { useTranslation } from "react-i18next"
import { KeyRound, MessageSquare, Sparkles } from "lucide-react"
import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import type { SyncScopes } from "@/lib/sync/types"
import { cn } from "@/lib/utils"
import { FormDialogHint } from "@/components/ui/form-dialog"

export const scopeLabels = {
  credentials: "syncScopeCredentials",
  ai_config: "syncScopeAIConfig",
  sessions: "syncScopeSessions",
} as const

const authorizationOptions = [
  { key: "credentials", icon: KeyRound, hint: "syncAuthorizeCredentialsHint" },
  { key: "ai_config", icon: Sparkles, hint: "syncAuthorizeAIConfigHint" },
  { key: "sessions", icon: MessageSquare, hint: "syncAuthorizeSessionsHint" },
] as const

export function SyncScopeOptions({
  value,
  disabled,
  onChange,
}: {
  value: SyncScopes
  disabled?: boolean
  onChange: (value: SyncScopes) => void
}) {
  const { t } = useTranslation("settingsManagementBackup")
  const id = useId()
  return (
    <div className="divide-y border-y">
      {authorizationOptions.map(({ key, icon: Icon, hint }) => (
        <div key={key} className={cn("flex items-center gap-1 px-2 py-3 transition-colors", value[key] && "bg-muted/50", !disabled && "hover:bg-muted/30")}>
          <Label htmlFor={`${id}-${key}`} className={cn("flex cursor-pointer items-center gap-3", disabled && "cursor-default opacity-60")}>
            <Icon className="size-4 shrink-0 text-muted-foreground" />
            {t(scopeLabels[key])}
          </Label>
          <FormDialogHint ariaLabel={t(hint)}>{t(hint)}</FormDialogHint>
          <span id={`${id}-${key}-hint`} className="sr-only">{t(hint)}</span>
          <Checkbox
            id={`${id}-${key}`}
            aria-describedby={`${id}-${key}-hint`}
            className="ml-auto"
            checked={value[key]}
            disabled={disabled}
            onCheckedChange={(checked) => onChange({ ...value, [key]: checked === true })}
          />
        </div>
      ))}
    </div>
  )
}
