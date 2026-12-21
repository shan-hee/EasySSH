import { useState, useEffect } from "react"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { Check } from "lucide-react"
import { Spinner } from "@easyssh/app/components/ui/spinner"
import { ownerApi } from "../lib/api/owner"
import { ownerSession } from "../platform/owner-session"
import { useSystemConfig } from "@easyssh/app/contexts/system-config-context"
import { AUTHENTICATED_FALLBACK, getAuthRedirectDecision, getCurrentBrowserPath } from "../platform/auth-redirect"
import { useQueryClient } from "@tanstack/react-query"
import { setAuthenticatedAuthStatus } from "../platform/auth-status-query"
import { Button } from "@easyssh/app/components/ui/button"
import { Input } from "@easyssh/app/components/ui/input"
import { Field, FieldLabel } from "@easyssh/app/components/ui/field"
import { getErrorMessage } from "@easyssh/app/lib/error-utils"
import { AnimatedStateText } from "@easyssh/app/components/motion/animated-state-text"

type SetupPhase = "idle" | "creating" | "created"

export default function SetupPage() {
  const { t: common } = useTranslation("common")
  const { t } = useTranslation("setup")
  const navigate = useNavigate()
  const { authStatus, isLoading } = useSystemConfig()
  const queryClient = useQueryClient()
  const [username, setUsername] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const [confirmation, setConfirmation] = useState("")
  const [phase, setPhase] = useState<SetupPhase>("idle")
  const [error, setError] = useState("")
  const busy = phase !== "idle"
  const created = phase === "created"
  useEffect(() => {
    if (isLoading || !authStatus || busy) return
    const decision = getAuthRedirectDecision("setup", authStatus, { currentPath: getCurrentBrowserPath() })
    if (decision.type === "redirect") navigate(decision.href, { replace: true })
  }, [authStatus, isLoading, busy, navigate])
  const prepare = async (event: React.FormEvent) => {
    event.preventDefault()
    if (busy || !authStatus?.need_init) return
    setError("")
    if (password !== confirmation) { setError(t("passwordMismatch")); return }
    if ([...password].length < 9) { setError(t("passwordLength")); return }
    setPhase("creating")
    try {
      const result = await ownerApi.initialize({ username, email, password })
      ownerSession.begin(result.csrf_token)
      setPhase("created")
      setPassword("")
      setConfirmation("")
      try {
        setAuthenticatedAuthStatus(queryClient, {
          user: result.owner,
          session_id: result.session_id,
        })
        await navigate(AUTHENTICATED_FALLBACK, { replace: true })
      } catch {
        // Initialization succeeded. Recover the status read without repeating the write.
        setError(common("authStatusUnavailable"))
      }
    } catch (error) {
      setError(getErrorMessage(error, t("failed")))
      setPhase("idle")
    }
  }
  if (!busy && (isLoading || !authStatus?.need_init)) {
    return <Spinner className="mx-auto size-6 text-muted-foreground" />
  }
  if (created && error) {
    return (
      <section role="status" className="space-y-4">
        <h1 className="text-xl font-semibold">{t("created")}</h1>
        <p className="text-sm text-muted-foreground">{error}</p>
        <Button onClick={() => window.location.reload()}>{common("retry")}</Button>
      </section>
    )
  }
  return (
    <form onSubmit={prepare} className="space-y-5" aria-busy={busy}>
      <div className="space-y-2"><h1 className="text-2xl font-semibold">{t("title")}</h1><p className="text-sm leading-6 text-muted-foreground text-pretty">{t("description")}</p></div>
      <Field><FieldLabel htmlFor="setup-name">{t("username")}</FieldLabel><Input id="setup-name" autoComplete="nickname" value={username} onChange={(e) => setUsername(e.target.value)} maxLength={50} readOnly={busy} required /></Field>
      <Field><FieldLabel htmlFor="setup-email">{t("email")}</FieldLabel><Input id="setup-email" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} readOnly={busy} required /></Field>
      <Field><FieldLabel htmlFor="setup-password">{t("password")}</FieldLabel><Input id="setup-password" aria-describedby="setup-hint" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)} readOnly={busy} required /><p id="setup-hint" className="text-xs leading-5 text-muted-foreground">{t("passwordHint")}</p></Field>
      <Field><FieldLabel htmlFor="setup-confirm">{t("confirmPassword")}</FieldLabel><Input id="setup-confirm" aria-invalid={!!error && password !== confirmation} aria-describedby={error && password !== confirmation ? "setup-error" : undefined} type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)} readOnly={busy} required /></Field>
      {error && <p id="setup-error" role="alert" className="text-sm leading-5 text-negative [overflow-wrap:anywhere]">{error}</p>}
      <Button type="submit" size="lg" className="w-full disabled:opacity-100" disabled={busy}>
        <AnimatedStateText value={created ? "created" : phase}>
          <span className="inline-flex items-center justify-center gap-2">
            {created ? <Check aria-hidden="true" /> : busy ? <Spinner aria-hidden="true" /> : null}
            {t(created ? "created" : busy ? "createAdminSubmitting" : "continue")}
          </span>
        </AnimatedStateText>
      </Button>
    </form>
  )
}
