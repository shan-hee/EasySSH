import { useId } from "react"
import { useTranslation } from "react-i18next"
import {
  Check,
  Eye,
  FileCode2,
  FolderPen,
  SlidersHorizontal,
  Terminal,
  TriangleAlert,
} from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { ServerScopePicker } from "@/components/servers/server-scope-picker"
import { TokenPermissionActions, useActionLabel } from "./token-permission-fields"
import { ApprovedScriptsField } from "@/components/sharing/grant-permissions"
import {
  presetPermissions,
  tokenResourceLimit,
  type TokenAuthorizationDraft,
  type TokenPermissions,
  type TokenPreset,
} from "@/lib/token-authorization"
import { cn } from "@/lib/utils"
import type { Server } from "@/lib/server-types"
import type { Script } from "@/lib/script-types"

const presets = ["inspect", "files", "scripts", "operations"] as const
const icons: Record<Exclude<TokenPreset, "custom">, typeof Eye> = {
  inspect: Eye,
  files: FolderPen,
  scripts: FileCode2,
  operations: Terminal,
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
  onOpenPermissionsTab?: () => void
}) {
  const { t } = useTranslation("automation")
  const actionLabel = useActionLabel()
  const id = useId()
  const { actions } = value.permissions
  const changePermissions = (permissions: TokenPermissions, preset: TokenPreset = "custom") =>
    onChange({ ...value, preset, permissions })

  const needsScripts = actions.includes("scripts.execute") && value.permissions.scripts.length === 0

  return (
    <div className="min-w-0 space-y-4">
      <section className="space-y-2.5" aria-labelledby={`${id}-purpose`}>
        <h3 id={`${id}-purpose`} className="text-xs font-medium text-foreground">
          {t("authorization.purposeTitle")}
        </h3>

        <div className="grid gap-2.5 sm:grid-cols-2">
          {presets.map((preset) => {
            const Icon = icons[preset]
            const selected = value.preset === preset
            return (
              <label
                key={preset}
                className={cn(
                  "relative flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-ring",
                  selected
                    ? "border-primary bg-primary/[0.04] ring-1 ring-primary/15"
                    : "bg-card hover:border-foreground/20 hover:bg-muted/30",
                )}
              >
                <input
                  type="radio"
                  name={`${id}-purpose`}
                  className="sr-only"
                  value={preset}
                  checked={selected}
                  disabled={disabled}
                  onChange={() => changePermissions(presetPermissions(preset), preset)}
                />
                <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
                <span className="min-w-0 flex-1 pr-4">
                  <span className="block text-sm font-medium text-foreground">
                    {t(`authorization.presets.${preset}.name`)}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-muted-foreground">
                    {t(`authorization.presets.${preset}.description`)}
                  </span>
                </span>
                <span
                  aria-hidden="true"
                  className={cn(
                    "absolute right-3 top-3 flex size-4 items-center justify-center rounded-full border transition-colors",
                    selected
                      ? "border-primary bg-primary text-primary-foreground"
                      : "border-muted-foreground/30 bg-transparent",
                  )}
                >
                  {selected ? <Check className="size-2.5 stroke-[3]" /> : null}
                </span>
              </label>
            )
          })}
        </div>

        {/* 生效权限摘要条 + 快捷跳转至精细权限 Tab */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-muted/35 px-3 py-2">
          <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5" aria-label={t("authorization.permissions")}>
            {actions.map((action) => (
              <Badge key={action} variant="secondary" className="rounded-md bg-background/85 font-normal">
                {actionLabel(action)}
              </Badge>
            ))}
            {!actions.length && (
              <span className="text-xs text-muted-foreground">{t("authorization.noPermissions")}</span>
            )}
          </div>
          {onOpenPermissionsTab ? (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-7 shrink-0 gap-1.5 px-2 text-xs text-muted-foreground hover:text-foreground"
              onClick={onOpenPermissionsTab}
            >
              <SlidersHorizontal className="size-3" />
              {t("authorization.customize")}
            </Button>
          ) : null}
        </div>

        {needsScripts && onOpenPermissionsTab ? (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
            <span className="flex items-center gap-1.5">
              <TriangleAlert className="size-3.5 shrink-0" />
              {t("authorization.issues.selectScripts")}
            </span>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-7 px-2.5 text-xs"
              onClick={onOpenPermissionsTab}
            >
              {t("dialogTabs.permissions")}
            </Button>
          </div>
        ) : null}
      </section>

      <section className="space-y-2 border-t border-divider pt-4" aria-labelledby={`${id}-scope`}>
        <h3 id={`${id}-scope`} className="text-xs font-medium text-foreground">
          {t("authorization.scopeTitle")}
        </h3>
        <ServerScopePicker
          servers={servers}
          value={value.serverIds}
          loading={loading}
          disabled={disabled}
          limit={tokenResourceLimit}
          onChange={(serverIds) => onChange({ ...value, serverIds })}
        />
      </section>

      {(actions.includes("terminal.connect") || actions.includes("scripts.execute")) && (
        <div className="space-y-2">
          {actions.includes("terminal.connect") && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="leading-5">{t("commandWarning")}</p>
            </div>
          )}
          {actions.includes("scripts.execute") && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="leading-5">{t("authorization.scriptEffects")}</p>
            </div>
          )}
        </div>
      )}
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
  const { actions } = value.permissions
  const changePermissions = (permissions: TokenPermissions, preset: TokenPreset = "custom") =>
    onChange({ ...value, preset, permissions })

  return (
    <div className="min-w-0 space-y-4">
      <TokenPermissionActions
        value={value.permissions}
        disabled={disabled}
        onChange={(permissions) => changePermissions(permissions)}
      />

      {actions.includes("scripts.execute") && (
        <div className="border-t border-divider pt-4">
          <ApprovedScriptsField
            value={value.permissions.scripts}
            scripts={scripts}
            disabled={disabled}
            onChange={(allowed) =>
              changePermissions({ ...value.permissions, scripts: allowed }, value.preset)
            }
          />
        </div>
      )}

      {(actions.includes("terminal.connect") || actions.includes("scripts.execute")) && (
        <div className="space-y-2">
          {actions.includes("terminal.connect") && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="leading-5">{t("commandWarning")}</p>
            </div>
          )}
          {actions.includes("scripts.execute") && (
            <div className="flex items-start gap-2 rounded-md border border-amber-500/25 bg-amber-500/[0.06] px-3.5 py-2.5 text-xs text-amber-800 dark:text-amber-300">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0" />
              <p className="leading-5">{t("authorization.scriptEffects")}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
