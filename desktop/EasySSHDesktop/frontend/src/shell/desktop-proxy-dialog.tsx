import { useEffect, useId, useState, type FormEvent } from "react"
import { useTranslation } from "react-i18next"
import { Globe, Loader2, Monitor, SlidersHorizontal, Unplug, toast } from "@easyssh/app/desktop"
import { Button } from "@easyssh/app/components/ui/button"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogHint,
} from "@easyssh/app/components/ui/form-dialog"
import { Input } from "@easyssh/app/components/ui/input"
import { Label } from "@easyssh/app/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@easyssh/app/components/ui/radio-group"
import { cn } from "@easyssh/app/lib/utils"
import {
  defaultDesktopProxyConfig,
  isValidDesktopProxyCredentials,
  isValidDesktopProxyURL,
  loadDesktopProxyConfig,
  saveDesktopProxyConfig,
  type DesktopProxyConfig,
} from "../adapters/desktop-proxy"

const proxyModes = [
  { value: "system", icon: Monitor, title: "proxySystemLabel", description: "proxySystemDescription" },
  { value: "direct", icon: Unplug, title: "proxyDirectLabel", description: "proxyDirectDescription" },
  { value: "manual", icon: SlidersHorizontal, title: "proxyManualLabel", description: "proxyManualDescription" },
] as const

export function DesktopProxyDialog({ open, onOpenChange, platform }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  platform?: string
}) {
  const { t } = useTranslation("desktop")
  const id = useId()
  const [config, setConfig] = useState<DesktopProxyConfig>(defaultDesktopProxyConfig)
  const [attempt, retry] = useState(0)
  const [loading, setLoading] = useState(true)
  const [loadFailed, setLoadFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")

  useEffect(() => {
    if (!open) return
    setLoading(true)
    setLoadFailed(false)
    setError("")
    let active = true
    void loadDesktopProxyConfig().then((next) => {
      if (active) setConfig(next)
    }).catch(() => {
      if (active) setLoadFailed(true)
    }).finally(() => {
      if (active) setLoading(false)
    })
    return () => { active = false }
  }, [open, attempt])

  const invalidURL = config.mode === "manual" && !isValidDesktopProxyURL(config.url)
  const invalidCredentials = !isValidDesktopProxyCredentials(config)
  const handleSave = async (event: FormEvent) => {
    event.preventDefault()
    if (loading || loadFailed || saving || invalidURL || invalidCredentials) return
    setSaving(true)
    setError("")
    try {
      await saveDesktopProxyConfig(config)
      toast.success(t("proxySavedMessage"))
      onOpenChange(false)
    } catch {
      setError(t("proxySaveFailedMessage"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(open) => { if (!saving) onOpenChange(open) }}>
      <DialogContent
        onExitComplete={() => { setConfig(defaultDesktopProxyConfig); setLoading(true) }}
        showCloseButton={!saving}
        dismissOnEscape={!saving}
        className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-[520px] [--wails-draggable:no-drag]`}
      >
        <FormDialogHeader
          icon={<Globe className="size-4" />}
          title={t("networkProxyLabel")}
          description={t("proxyDialogDescription")}
        />
        {loading ? (
          <div className="flex items-center justify-center gap-2 px-6 py-12 text-sm text-muted-foreground" role="status">
            <Loader2 className="size-4 animate-spin" />{t("proxyLoadingLabel")}
          </div>
        ) : loadFailed ? (
          <div className="flex flex-wrap items-center justify-between gap-2 px-6 py-6">
            <p className="text-sm text-negative" role="alert">{t("proxyLoadFailedMessage")}</p>
            <Button variant="outline" size="sm" onClick={() => retry(n => n + 1)}>{t("common:retry")}</Button>
          </div>
        ) : (
          <form onSubmit={handleSave} className="flex min-h-0 flex-1 flex-col">
            <FormDialogBody disabled={saving}>
              <RadioGroup className="gap-0 divide-y divide-divider" aria-label={t("proxyModeLabel")} value={config.mode} disabled={saving}
                onValueChange={value => {
                  const mode = proxyModes.find(option => option.value === value)?.value
                  if (mode) setConfig(current => ({ ...current, mode }))
                  setError("")
                }}>
                {proxyModes.map(({ value, icon: Icon, title, description }) => (
                  <label key={value} htmlFor={`${id}-${value}`} className={cn(
                    "flex cursor-pointer items-center gap-3 py-3 first:pt-0",
                    saving && "pointer-events-none opacity-60",
                  )}>
                    <Icon className="size-4 shrink-0 text-muted-foreground" />
                    <span className="min-w-0 flex-1 space-y-1">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        {t(title)}
                        {value === "system" && <span className="rounded bg-muted px-1.5 py-0.5 text-xs font-normal text-muted-foreground">{t("proxyDefaultLabel")}</span>}
                        <FormDialogHint ariaLabel={t(value === "system" && platform !== "windows" ? "proxySystemEnvironmentDescription" : description)}>
                          {t(value === "system" && platform !== "windows" ? "proxySystemEnvironmentDescription" : description)}
                        </FormDialogHint>
                      </span>
                    </span>
                    <RadioGroupItem id={`${id}-${value}`} value={value} />
                  </label>
                ))}
              </RadioGroup>
              {config.mode === "manual" && (
                <div className="space-y-3 border-t border-divider pt-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center gap-1">
                      <Label htmlFor={`${id}-url`} className="text-xs font-medium">{t("proxyAddressLabel")}</Label>
                      <FormDialogHint ariaLabel={t("proxyAddressHint")}>{t("proxyAddressHint")}</FormDialogHint>
                    </div>
                    <Input id={`${id}-url`} className="h-9 bg-background font-mono text-sm" value={config.url} disabled={saving} placeholder="http://127.0.0.1:7890"
                      autoComplete="off" spellCheck={false} aria-invalid={config.url !== "" && invalidURL}
                      onChange={(event) => {
                        setConfig((current) => ({ ...current, url: event.target.value, password: "", hasPassword: false, passwordSet: true }))
                        setError("")
                      }} />
                    {config.url !== "" && invalidURL && (
                      <p role="alert" className="text-xs leading-5 text-destructive">{t("proxyAddressHint")}</p>
                    )}
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1.5">
                      <Label htmlFor={`${id}-username`} className="text-xs font-medium">{t("proxyUsernameLabel")}</Label>
                      <Input id={`${id}-username`} className="h-9 bg-background text-sm" value={config.username} disabled={saving}
                        autoComplete="off" autoCapitalize="none" spellCheck={false}
                        placeholder={t("proxyUsernamePlaceholder")}
                        aria-invalid={invalidCredentials}
                        onChange={(event) => {
                          setConfig((current) => ({ ...current, username: event.target.value, password: "", hasPassword: false, passwordSet: true }))
                          setError("")
                        }} />
                    </div>
                    <div className="space-y-1.5">
                      <div className="flex items-center gap-1">
                        <Label htmlFor={`${id}-password`} className="text-xs font-medium">{t("proxyPasswordLabel")}</Label>
                        <FormDialogHint ariaLabel={t(invalidCredentials ? "proxyCredentialsInvalidMessage" : "proxyAuthenticationHint")}>
                          {t(invalidCredentials ? "proxyCredentialsInvalidMessage" : "proxyAuthenticationHint")}
                        </FormDialogHint>
                      </div>
                      <Input id={`${id}-password`} className="h-9 bg-background text-sm" type="password" value={config.password}
                        disabled={saving || !config.username} autoComplete="new-password"
                        placeholder={t(config.hasPassword && !config.passwordSet ? "proxyPasswordSavedPlaceholder" : "proxyPasswordPlaceholder")}
                        aria-invalid={invalidCredentials}
                        onChange={(event) => {
                          setConfig((current) => ({ ...current, password: event.target.value, passwordSet: true }))
                          setError("")
                        }} />
                      {invalidCredentials && (
                        <p role="alert" className="text-xs leading-5 text-destructive">{t("proxyCredentialsInvalidMessage")}</p>
                      )}
                    </div>
                  </div>
                  {config.hasPassword && (
                    <Button type="button" variant="ghost" size="sm" disabled={saving}
                      onClick={() => {
                        setConfig((current) => ({ ...current, username: "", password: "", passwordSet: true, hasPassword: false }))
                        setError("")
                      }}>{t("proxyClearCredentialsLabel")}</Button>
                  )}
                </div>
              )}
              <div className="border-t border-divider pt-3">
                <FormDialogHint ariaLabel={t("proxyScopeDescription")}>{t("proxyScopeDescription")}</FormDialogHint>
              </div>
            </FormDialogBody>
            <FormDialogFooter
              status={error || undefined}
              statusTone="negative"
              statusRole="alert"
            >
              <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>{t("proxyCancelLabel")}</Button>
              <Button type="submit" size="sm" disabled={saving || invalidURL || invalidCredentials}>
                {saving && <Loader2 className="size-3.5 animate-spin" />}
                {t(saving ? "proxySavingLabel" : "proxySaveLabel")}
              </Button>
            </FormDialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  )
}
