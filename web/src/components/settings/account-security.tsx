import { toast } from "sonner"
import { useState } from "react"
import { useTranslation } from "react-i18next"
import { QRCodeSVG } from "qrcode.react"
import { Loader2, ShieldCheck } from "lucide-react"
import { SettingsSection } from "@easyssh/app/components/settings/settings-section"
import { AccountPassword } from "./account-password"
import { Button } from "@easyssh/app/components/ui/button"
import { Input } from "@easyssh/app/components/ui/input"
import { Label } from "@easyssh/app/components/ui/label"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import { useClientAuth } from "@easyssh/app/components/client-auth-provider"
import { ownerApi } from "../../lib/api/owner"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"

type TwoFactorStage = "password" | "setup" | "disable" | "backup"

function TwoStepVerification() {
  const { t } = useTranslation("accountSettings")
  const { user, refreshUser } = useClientAuth()
  const [stage, setStage] = useState<TwoFactorStage | undefined>()
  const [password, setPassword] = useState("")
  const [secret, setSecret] = useState("")
  const [otpauthURI, setOtpauthURI] = useState("")
  const [code, setCode] = useState("")
  const [backup, setBackup] = useState<string[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [revealed, setRevealed] = useState(false)
  const copyBackup = async () => {
    try {
      await navigator.clipboard.writeText(backup.join("\n"))
      toast.success(t("copyToastSuccess", { label: t("security2faBackupAllCodesLabel") }))
    } catch {
      toast.error(t("copyToastFailed"))
    }
  }
  const start = () => {
    setError(""); setCode(""); setPassword(""); setRevealed(false)
    setStage(user?.two_factor_enabled ? "disable" : "password")
  }
  // 启用分三步：验证当前密码取得密钥，验证器验证码确认后返回一次性恢复码。
  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy) return
    setBusy(true); setError("")
    try {
      if (stage === "password") {
        const setup = await ownerApi.setupTwoFactor(password)
        setPassword(""); setSecret(setup.secret); setOtpauthURI(setup.otpauth_uri); setStage("setup")
      } else if (stage === "setup") {
        setBackup(await ownerApi.enableTwoFactor(code.trim()))
        setStage("backup"); setRevealed(false); setCode(""); setSecret(""); setOtpauthURI("")
        await refreshUser()
      } else {
        await ownerApi.disableTwoFactor(code.trim())
        toast.success(t("security2faDisabledToast"))
        setStage(undefined); setCode("")
        await refreshUser()
      }
    } catch (error) {
      setError(getErrorMessage(error, t(stage === "password" ? "security2faGenerateFailed" : stage === "setup" ? "security2faEnableFailed" : "security2faDisableFailed")))
    } finally { setBusy(false) }
  }
  const close = () => { setStage(undefined); setPassword(""); setCode(""); setSecret(""); setOtpauthURI(""); setBackup([]); setError(""); setRevealed(false) }
  return <SettingsSection title={t("security2faTitle")} description={t("security2faDescription")}>
    <div className="flex flex-wrap items-center justify-between gap-4">
      <span className={user?.two_factor_enabled ? "text-sm text-positive" : "text-sm text-muted-foreground"}>
        {t(user?.two_factor_enabled ? "security2faStatusEnabled" : "security2faStatusDisabled")}
      </span>
      <Button variant="outline" disabled={busy || !user} onClick={start}>
        {t(user?.two_factor_enabled ? "security2faDisableDialogConfirm" : "security2faEnableButton")}
      </Button>
    </div>
    <Dialog open={!!stage} onOpenChange={(open) => { if (!open && !busy && stage !== "backup") close() }}>
      <DialogContent className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-md`} showCloseButton={!busy && stage !== "backup"}>
        <FormDialogHeader
          icon={<ShieldCheck className="size-4" />}
          title={t(stage === "backup" ? "security2faBackupDialogTitle" : stage === "disable" ? "security2faDisableDialogTitle" : "security2faTitle")}
          description={t(stage === "backup" ? "security2faBackupDialogDescription" : stage === "disable" ? "security2faDisableDialogDescription" : stage === "password" ? "security2faPasswordDescription" : "security2faQrDialogDescription")}
        />
        {stage === "backup" ? (
          <>
            <FormDialogBody>
              <div className="grid grid-cols-2 gap-2">
                {backup.map((value, index) => (
                  <code className="break-all rounded-md bg-muted p-2 text-center text-sm" key={index}>
                    {revealed ? value : "••••••••"}
                  </code>
                ))}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>
                  {t(revealed ? "hideSecret" : "showSecret")}
                </Button>
                <Button variant="outline" size="sm" onClick={() => void copyBackup()}>{t("security2faBackupCopyAllButton")}</Button>
              </div>
              <FormDialogHint ariaLabel={t("security2faBackupCopyHint")}>{t("security2faBackupCopyHint")}</FormDialogHint>
            </FormDialogBody>
            <FormDialogFooter status={error || undefined} statusTone="negative" statusRole="alert">
              <Button size="sm" disabled={busy} onClick={close}>{t("security2faBackupSavedButton")}</Button>
            </FormDialogFooter>
          </>
        ) : (
          <form onSubmit={submit} className="flex min-h-0 flex-1 flex-col">
            <FormDialogBody disabled={busy}>
              {stage === "password" ? (
                <div className="space-y-1.5">
                  <Label htmlFor="account-two-step-password" className="text-xs font-medium">{t("securityCurrentPasswordLabel")}</Label>
                  <Input id="account-two-step-password" className="h-9 bg-background text-sm" disabled={busy} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required autoFocus />
                </div>
              ) : (
                <>
                  {stage === "setup" && (
                    <div className="space-y-3">
                      <div className="mx-auto w-fit rounded-lg bg-white p-3"><QRCodeSVG value={otpauthURI} size={160} /></div>
                      <div className="space-y-1 rounded-md bg-muted/40 p-2.5 text-center">
                        <p className="text-xs text-muted-foreground">{t("security2faQrDialogOrManual")}</p>
                        <code className="block select-all break-all font-mono text-xs">{secret}</code>
                      </div>
                    </div>
                  )}
                  <div className="space-y-1.5">
                    <Label htmlFor="account-two-step" className="text-xs font-medium">{t(stage === "disable" ? "security2faDisableCodeLabel" : "security2faCodeInputLabel")}</Label>
                    <Input id="account-two-step" className="h-9 bg-background font-mono text-sm" disabled={busy} inputMode={stage === "setup" ? "numeric" : "text"} autoComplete="one-time-code" value={code} onChange={(e) => setCode(e.target.value)} required autoFocus />
                  </div>
                </>
              )}
            </FormDialogBody>
            <FormDialogFooter status={error || undefined} statusTone="negative" statusRole="alert">
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={close}>{t("common:cancel")}</Button>
              <Button type="submit" variant={stage === "disable" ? "destructive" : "default"} size="sm" disabled={busy || (stage === "password" ? !password : !code.trim())}>
                {busy && <Loader2 className="size-3.5 animate-spin" />}
                {t(stage === "disable" ? "security2faDisableDialogConfirm" : stage === "password" ? "security2faContinueButton" : "security2faEnableButton")}
              </Button>
            </FormDialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  </SettingsSection>
}

export function AccountSecurity() {
  return <div className="space-y-8"><AccountPassword /><TwoStepVerification /></div>
}
