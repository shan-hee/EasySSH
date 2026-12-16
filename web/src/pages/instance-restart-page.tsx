import { useEffect, useState } from "react"
import { useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { Loader2, CheckCircle2, AlertTriangle } from "lucide-react"
import { Button } from "@easyssh/app/components/ui/button"
import { getApiUrl } from "../platform/config"
import { ownerSession } from "../platform/owner-session"
import type { components } from "@easyssh/app/generated/openapi"

type Operation = components["schemas"]["InstanceActivationOperation"]

// This page lives outside the authenticated shell: a lost session must not
// interrupt tracking. The operation ID grants only access to its own status.
export function InstanceRestartPage() {
  const { t } = useTranslation("settingsManagementBackup")
  const [params] = useSearchParams()
  const id = params.get("operation") || ""
  const [operation, setOperation] = useState<Operation | null>(null)
  const [timedOut, setTimedOut] = useState(false)
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    setOperation(null)
    // 恢复后的实例可能不再认可当前会话，完成后重新登录。
    ownerSession.end()
    if (!/^[a-f0-9]{64}$/.test(id)) { setTimedOut(true); return }
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const controller = new AbortController()
    const deadline = Date.now() + 300_000
    setTimedOut(false)
    const poll = async () => {
      try {
        const response = await fetch(`${getApiUrl()}/backup/activation/status/${id}`, { cache: "no-store", credentials: "omit", signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
        if (response.ok) {
          const next = await response.json() as Operation
          if (!cancelled && next.id === id) {
            setOperation(next)
            if (next.status === "succeeded" || next.status === "rolled_back") return
          }
        }
      } catch { /* The backend is expected to be unreachable during restart. */ }
      if (cancelled) return
      if (Date.now() >= deadline) { setTimedOut(true); return }
      timer = setTimeout(poll, 1500)
    }
    void poll()
    return () => { cancelled = true; controller.abort(); clearTimeout(timer) }
  }, [id, attempt])

  const done = operation?.status === "succeeded" || operation?.status === "rolled_back"
  const valid = /^[a-f0-9]{64}$/.test(id)
  const message = !valid ? "instanceRestartInvalid" : timedOut ? "instanceRestartTimeout" : operation?.status === "succeeded" ? "instanceRestartSucceeded" : operation?.status === "rolled_back" ? "instanceRestartRolledBack" : "instanceRestartWaiting"
  return <main className="flex min-h-dvh items-center justify-center bg-background p-6">
    <section className="w-full max-w-md space-y-4 text-center" aria-live="polite">
      {operation?.status === "succeeded" ? <CheckCircle2 className="mx-auto size-7 text-positive" /> : done || timedOut ? <AlertTriangle className="mx-auto size-7 text-caution" /> : <Loader2 className="mx-auto size-7 animate-spin text-muted-foreground" />}
      <h1 className="text-xl font-semibold">{t("instanceRestartTitle")}</h1>
      <p className="text-sm leading-6 text-muted-foreground">{t(message)}</p>
      {(done || !valid) && <Button onClick={() => window.location.replace("/login")}>{t("instanceRestartLogin")}</Button>}
      {valid && timedOut && <Button variant="outline" onClick={() => setAttempt(value => value + 1)}>{t("instanceRestartRetry")}</Button>}
    </section>
  </main>
}
