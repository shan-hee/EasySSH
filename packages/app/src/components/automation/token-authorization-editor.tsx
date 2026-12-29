import { useId } from "react"
import { useTranslation } from "react-i18next"
import { TriangleAlert } from "lucide-react"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { ServerScopePicker } from "@/components/servers/server-scope-picker"
import { TokenPermissionActions } from "./token-permission-fields"
import { ApprovedScriptsField } from "@/components/sharing/grant-permissions"
import {
  presetPermissions,
  tokenResourceLimit,
  type TokenAuthorizationDraft,
  type TokenContextScopes,
  type TokenPermissions,
} from "@/lib/token-authorization"
import { cn } from "@/lib/utils"
import type { Server } from "@/lib/server-types"
import type { Script } from "@/lib/script-types"

const presets = ["inspect", "files", "scripts", "operations"] as const

function TokenRiskWarning({ permissions }: { permissions: TokenPermissions }) {
  const { t } = useTranslation("automation")
  const command = permissions.actions.includes("terminal.connect")
  const script = permissions.actions.includes("scripts.execute")
  if (!command && !script) return null
  return (
    <div className="flex items-start gap-2 rounded-md border border-caution/25 bg-caution/[0.06] px-3 py-2 text-xs leading-5 text-caution">
      <TriangleAlert className="mt-0.5 size-4 shrink-0" />
      <div>
        {command && <p>{t("commandWarning")}</p>}
        {script && <p>{t("authorization.scriptEffects")}</p>}
      </div>
    </div>
  )
}

export function TokenQuickAuthorizationFields({
  value,
  servers,
  disabled,
  loading,
  onChange,
  onOpenPermissionsTab,
}: {
  value: TokenAuthorizationDraft
  servers: Server[]
  disabled: boolean
  loading: boolean
  onChange: (draft: TokenAuthorizationDraft) => void
  onOpenPermissionsTab: () => void
}) {
  const { t } = useTranslation("automation")
  const { t: sharing } = useTranslation("sharing")
  const id = useId()
  const { preset, permissions } = value
  const hasScripts = permissions.actions.includes("scripts.execute")
  const needsScripts = hasScripts && !permissions.scripts.length
  const showWarning = hasScripts || permissions.actions.includes("terminal.connect")

  return (
    <div className="min-w-0 space-y-4">
      <section className="space-y-1.5" aria-labelledby={id}>
        <div className="flex min-h-5 items-center gap-1">
          <h3 id={id} className="text-xs font-medium">{t("authorization.purposeTitle")}</h3>
          {preset === "custom" ? (
            <span className="text-xs text-primary">{t("authorization.presets.custom.name")}</span>
          ) : (
            <FormDialogHint ariaLabel={t("authorization.purposeTitle")}>
              {t(`authorization.presets.${preset}.description`)}
            </FormDialogHint>
          )}
          {needsScripts && (
            <Button
              type="button"
              variant="link"
              size="sm"
              className="ml-auto h-5 px-0 text-xs"
              disabled={disabled}
              onClick={onOpenPermissionsTab}
            >
              {sharing("selectScript")}
            </Button>
          )}
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {presets.map((option) => (
            <label
              key={option}
              className={cn(
                "flex min-h-9 cursor-pointer items-center justify-center rounded-md border px-2 py-1 text-center text-sm font-medium transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                preset === option
                  ? "border-primary bg-primary/10 text-primary"
                  : "border-input bg-background text-muted-foreground hover:bg-surface-hover hover:text-foreground",
              )}
            >
              <input
                type="radio"
                name={id}
                className="sr-only"
                value={option}
                checked={preset === option}
                disabled={disabled}
                onChange={() => onChange({ ...value, preset: option, permissions: presetPermissions(option) })}
              />
              {t(`authorization.presets.${option}.name`)}
            </label>
          ))}
        </div>
      </section>

      <TokenRiskWarning permissions={permissions} />

      <section className="space-y-1.5" aria-labelledby={`${id}-scope`}>
        <h3 id={`${id}-scope`} className="text-xs font-medium">
          {t("authorization.scopeTitle")} <span aria-hidden="true" className="text-negative">*</span>
        </h3>
        <ServerScopePicker
          servers={servers}
          value={value.serverIds}
          loading={loading}
          disabled={disabled}
          limit={tokenResourceLimit}
          listClassName={showWarning ? "max-h-32" : "max-h-48"}
          onChange={(serverIds) => onChange({ ...value, serverIds })}
        />
      </section>
    </div>
  )
}

export function TokenDetailedPermissionsFields({
  value,
  scripts,
  disabled,
  onChange,
}: {
  value: TokenAuthorizationDraft
  scripts: Script[]
  disabled: boolean
  onChange: (draft: TokenAuthorizationDraft) => void
}) {
  const { t } = useTranslation("automation")
  const scopeKeys: (keyof TokenContextScopes)[] = ["server", "group", "global"]
  const checkedCount = scopeKeys.filter((key) => value.contextScopes[key]).length

  const toggleContextScope = (key: keyof TokenContextScopes, checked: boolean) => {
    if (!checked && checkedCount <= 1) return
    onChange({
      ...value,
      contextScopes: {
        ...value.contextScopes,
        [key]: checked,
      },
    })
  }

  return (
    <div className="min-w-0 space-y-4">
      <TokenPermissionActions
        value={value.permissions}
        disabled={disabled}
        onChange={(permissions) => onChange({ ...value, preset: "custom", permissions })}
      />
      {value.permissions.actions.includes("scripts.execute") && (
        <ApprovedScriptsField
          value={value.permissions.scripts}
          scripts={scripts}
          disabled={disabled}
          onChange={(allowed) => onChange({ ...value, permissions: { ...value.permissions, scripts: allowed } })}
        />
      )}
      <fieldset disabled={disabled} className="space-y-2 border-t pt-3">
        <legend className="text-xs font-medium text-foreground">
          {t("fineGrained.contextScopesTitle")}
        </legend>
        <div className="space-y-2">
          {scopeKeys.map((key) => {
            const checked = value.contextScopes[key]
            const locked = checked && checkedCount <= 1
            return (
              <label key={key} className={cn("flex items-center gap-2 text-sm", locked && "text-muted-foreground")}>
                <Checkbox
                  disabled={disabled || locked}
                  checked={checked}
                  onCheckedChange={(next) => toggleContextScope(key, next === true)}
                />
                <span>{t(`fineGrained.contextLevel.${key}`)}</span>
              </label>
            )
          })}
        </div>
      </fieldset>
      <TokenRiskWarning permissions={value.permissions} />
    </div>
  )
}
