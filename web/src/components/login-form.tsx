import { Spinner } from "@easyssh/app/components/ui/spinner"

import { useRef, useState, useCallback, useEffect } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { useQueryClient } from "@tanstack/react-query"
import { cn } from "@easyssh/app/lib/utils"
import { Button } from "@easyssh/app/components/ui/button"
import {
  Field,
  FieldLabel,
} from "@easyssh/app/components/ui/field"
import { Input } from "@easyssh/app/components/ui/input"
import { Checkbox } from "@easyssh/app/components/ui/checkbox"
import {
  InputOTP,
  InputOTPGroup,
  InputOTPSlot,
  InputOTPSeparator,
} from "@easyssh/app/components/ui/input-otp"
import { Eye, EyeOff } from "lucide-react"
import { toast } from "@easyssh/app/components/ui/sonner"
import { getAuthErrorCode, getAuthErrorMessage } from "../lib/auth-error"
import { ownerApi } from "../lib/api/owner"
import { ownerSession } from "../platform/owner-session"
import { AUTHENTICATED_FALLBACK, getSafeAuthNextPath } from "../platform/auth-redirect"
import { setAuthenticatedAuthStatus } from "../platform/auth-status-query"
import { useTranslation } from "react-i18next"

const TOTP_LENGTH = 6

export function LoginForm({
  className,
  ...props
}: React.ComponentProps<"div">) {
  const navigate = useNavigate()
  const [searchParams] = useSearchParams()
  const queryClient = useQueryClient()
  const { t: common } = useTranslation("common")
  const submitting = useRef(false)
  const passwordInput = useRef<HTMLInputElement>(null)
  const returnToPassword = useRef(false)
  const [isLoading, setIsLoading] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [rememberLogin, setRememberLogin] = useState(false)

  // 第二步：同一登录接口带上验证器验证码或备份码
  const [requires2FA, setRequires2FA] = useState(false)
  const [useBackupCode, setUseBackupCode] = useState(false)
  const [twoFactorCode, setTwoFactorCode] = useState("")

  const [lockMessage, setLockMessage] = useState("")
  const isLocked = lockMessage !== ""
  const lockToastId = useRef<string | number | null>(null)

  const { t: tAuth } = useTranslation("auth")

  const resetLogin = useCallback(() => {
    returnToPassword.current = true
    setLockMessage("")
    setRequires2FA(false)
    setUseBackupCode(false)
    setTwoFactorCode("")
    setPassword("")
  }, [])

  const dismissLockToast = useCallback(() => {
    if (lockToastId.current !== null) {
      toast.dismiss(lockToastId.current)
      lockToastId.current = null
    }
    resetLogin()
  }, [resetLogin])

  useEffect(() => {
    return () => {
      if (lockToastId.current !== null) toast.dismiss(lockToastId.current)
    }
  }, [])

  // 登录成功后的回跳路径,优先使用 /login?next=xxx 中的 next
  const getRedirectTarget = useCallback(() => {
    return getSafeAuthNextPath(searchParams.get("next")) ?? AUTHENTICATED_FALLBACK
  }, [searchParams])

  const login = useCallback(async (code?: string) => {
    if (submitting.current || isLocked) return
    submitting.current = true
    setIsLoading(true)
    try {
      const result = await ownerApi.login({ email, password, remember: rememberLogin, ...(code ? { code } : {}) })
      ownerSession.begin(result.csrf_token)
      setPassword("")
      setTwoFactorCode("")
      try {
        setAuthenticatedAuthStatus(queryClient, {
          user: result.owner,
          session_id: result.session_id,
        })
        navigate(getRedirectTarget(), { replace: true })
      } catch {
        // The login already succeeded. Never resubmit a password or a one-time code here.
        toast.error(tAuth("loginRedirectFailedTitle"), {
          description: common("authStatusUnavailable"),
          duration: Infinity,
          action: { label: common("retry"), onClick: () => window.location.reload() },
        })
      }
    } catch (error: unknown) {
      const errorCode = getAuthErrorCode(error)
      setShowPassword(false)
      setTwoFactorCode("")
      if (errorCode === "two_factor_required") {
        setRequires2FA(true)
      } else if (errorCode === "initialization_required") {
        navigate("/setup", { replace: true })
      } else if (errorCode === "login_temporarily_locked") {
        const message = getAuthErrorMessage(error, tAuth, tAuth("loginAccountLockedDesc"))
        setLockMessage(message)
        if (lockToastId.current !== null) toast.dismiss(lockToastId.current)
        lockToastId.current = toast.error(tAuth("loginAccountLockedTitle"), {
          description: message,
          duration: Infinity,
          dismissible: false,
          action: {
            label: tAuth("loginAccountLockedRetry"),
            onClick: dismissLockToast,
          },
        })
      } else {
        toast.error(tAuth(code ? "login2faToastFailedTitle" : "loginToastFailedTitle"), {
          description: getAuthErrorMessage(error, tAuth, tAuth(code ? "login2faToastFailedDesc" : "loginToastFailedDesc")),
        })
      }
    } finally {
      submitting.current = false
      setIsLoading(false)
    }
  }, [common, dismissLockToast, email, getRedirectTarget, isLocked, navigate, password, queryClient, rememberLogin, tAuth])

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    void login()
  }

  const handle2FASubmit = (e?: React.FormEvent) => {
    e?.preventDefault()
    const code = twoFactorCode.trim()
    if (!code || (!useBackupCode && code.length !== TOTP_LENGTH)) {
      toast.error(tAuth("login2faToastCodeRequired"))
      return
    }
    void login(code)
  }

  useEffect(() => {
    if (requires2FA || !returnToPassword.current || !passwordInput.current) return
    returnToPassword.current = false
    passwordInput.current.focus({ preventScroll: true })
  }, [requires2FA, isLocked])

  // 返回到账号密码登录
  const handleBack = resetLogin

  const toggleBackupCode = () => {
    setUseBackupCode((current) => !current)
    setTwoFactorCode("")
  }

  return (
    <div className={cn("space-y-6", className)} {...props}>
      <header className="space-y-2">
        <h1 className="text-2xl font-semibold">{tAuth(requires2FA ? "login2faRequiredTitle" : "loginTitle")}</h1>
        {requires2FA && <p className="text-sm leading-6 text-muted-foreground">{tAuth("login2faRequiredDesc")}</p>}
      </header>
      <form className="space-y-5" aria-busy={isLoading} onSubmit={requires2FA ? handle2FASubmit : handleSubmit}>
        {requires2FA ? (
          <Field>
            <FieldLabel htmlFor="2fa-code">{tAuth(useBackupCode ? "login2faBackupCodeLabel" : "login2faCodePlaceholder")}</FieldLabel>
            {useBackupCode ? (
              <Input id="2fa-code" type="password" autoComplete="one-time-code" autoCapitalize="characters"
                spellCheck={false} maxLength={32} value={twoFactorCode} disabled={isLocked || isLoading}
                onChange={event => setTwoFactorCode(event.target.value)} className="font-mono" autoFocus />
            ) : (
              <div className="flex justify-center">
                <InputOTP
                  id="2fa-code"
                  inputMode="numeric"
                  autoComplete="one-time-code"
                  pattern="[0-9]*"
                  maxLength={TOTP_LENGTH}
                  value={twoFactorCode}
                  disabled={isLocked || isLoading}
                  onChange={value => {
                    setTwoFactorCode(value)
                    // Submit only when the user completes a code, never from a render or a retry.
                    if (value.length === TOTP_LENGTH) void login(value)
                  }}
                  autoFocus
                >
                  <InputOTPGroup>{[0, 1, 2].map(index => <InputOTPSlot key={index} index={index} />)}</InputOTPGroup>
                  <InputOTPSeparator />
                  <InputOTPGroup>{[3, 4, 5].map(index => <InputOTPSlot key={index} index={index} />)}</InputOTPGroup>
                </InputOTP>
              </div>
            )}
          </Field>
        ) : (
          <>
            <Field>
              <FieldLabel htmlFor="email">{tAuth("loginEmailLabel")}</FieldLabel>
              <Input id="email" name="email" type="email" required autoComplete="username" autoCapitalize="none"
                placeholder={tAuth("loginEmailPlaceholder")} disabled={isLoading} value={email} onChange={event => setEmail(event.target.value)} />
            </Field>
            <Field>
              <FieldLabel htmlFor="password">{tAuth("loginPasswordLabel")}</FieldLabel>
              <div className="relative">
                <Input ref={passwordInput} id="password" name="password" autoComplete="current-password" required className="pr-10"
                  type={showPassword ? "text" : "password"} value={password} placeholder={tAuth("loginPasswordPlaceholder")}
                  disabled={isLoading} onChange={event => setPassword(event.target.value)} />
                <Button type="button" variant="ghost" size="icon-sm" className="absolute right-1 top-1/2 -translate-y-1/2"
                  aria-pressed={showPassword} aria-label={tAuth("showPassword")} title={tAuth(showPassword ? "hidePassword" : "showPassword")}
                  onClick={() => setShowPassword(!showPassword)}>{showPassword ? <EyeOff /> : <Eye />}</Button>
              </div>
            </Field>
            <label className="flex cursor-pointer items-center gap-2 text-sm">
              <Checkbox checked={rememberLogin} disabled={isLoading} onCheckedChange={value => setRememberLogin(value === true)} />
              {tAuth("loginRememberMe")}
            </label>
          </>
        )}
        <Button type="submit" size="lg" className="w-full"
          disabled={isLocked || isLoading || (requires2FA && (useBackupCode ? !twoFactorCode.trim() : twoFactorCode.length !== TOTP_LENGTH))}>
          {isLoading && <Spinner aria-hidden />}
          {requires2FA ? tAuth(isLoading ? "login2faSubmitting" : "login2faSubmit") : tAuth(isLoading ? "loginSubmitting" : "loginSubmit")}
        </Button>
        {requires2FA && (
          <div className="flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
            <Button type="button" variant="link" disabled={isLoading || isLocked} className="h-auto whitespace-normal text-sm" onClick={toggleBackupCode}>
              {tAuth(useBackupCode ? "login2faUseAuthenticator" : "login2faBackupHint")}
            </Button>
            <Button type="button" variant="ghost" disabled={isLoading} onClick={handleBack}>{tAuth("login2faBack")}</Button>
          </div>
        )}
      </form>
    </div>
  )
}
