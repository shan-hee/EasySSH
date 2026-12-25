import { useState } from "react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"
import { FormDialogHint } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"

export const DAY_MS = 86_400_000
const DEFAULT_DURATION = 30 * DAY_MS
type Choice = number | "keep" | "custom" | "long"

function localDateTime(ms: number) {
  if (!Number.isFinite(ms)) return ""
  const date = new Date(ms)
  return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function validTokenConnections(value: number) {
  return Number.isInteger(value) && value >= 1 && value <= 100
}

// Presets run from activation (or submission when immediate). Custom dates are absolute.
export function useTokenValidity({
  grantExpiry,
  existing,
}: {
  grantExpiry?: string | null
  existing?: { start: string; end: string | null }
}) {
  const { t } = useTranslation("automation")
  const { t: sharing } = useTranslation("sharing")
  const [initialTime] = useState(() => Date.now())
  const [start, setStart] = useState(() => localDateTime(existing ? Date.parse(existing.start) : initialTime))
  const [end, setEnd] = useState("")
  const initialChoice = existing ? (existing.end === null ? "long" : "keep") : DEFAULT_DURATION
  const [choice, setChoice] = useState<Choice>(initialChoice)
  const cap = grantExpiry ? Date.parse(grantExpiry) : Infinity
  const options: { value: Choice; label: string }[] = [
    { value: 30 * 60_000, label: t("minutesOption", { count: 30 }) },
    { value: 120 * 60_000, label: t("hoursOption", { count: 2 }) },
    ...[7, 30, 90, 180, 365].map(days => ({ value: days * DAY_MS, label: t("daysOption", { count: days }) })),
    { value: "long", label: sharing("longLived") },
  ]

  const resolve = (now: number) => {
    const starts = existing ? Date.parse(existing.start) : Date.parse(start)
    const effectiveStart = Math.max(now, starts)
    if (choice === "long") {
      const error = grantExpiry ? t("expiryHelp") : !Number.isFinite(starts) ? t("invalidRange") : undefined
      return { starts, expires: null, error, capped: false }
    }
    const requestedEnd = typeof choice === "number" ? effectiveStart + choice
      : choice === "keep" && existing?.end ? Date.parse(existing.end)
      : Date.parse(end)
    const expires = typeof choice === "number" ? Math.min(requestedEnd, cap) : requestedEnd
    const error = !Number.isFinite(starts) || !Number.isFinite(expires) || expires <= effectiveStart
      ? t("invalidRange")
      : expires > cap
        ? t("expiryHelp")
        : expires > now + 366 * DAY_MS
          ? t("expiryTooLate")
          : undefined
    return { starts, expires, error, capped: expires < requestedEnd }
  }
  const preview = resolve(initialTime)
  const label = preview.capped ? t("grantExpiry")
    : choice === "keep" ? t("edit.keepExpiryShort")
    : options.find(option => option.value === choice)?.label ?? t("customRange")
  return {
    start, setStart, end, setEnd, choice, setChoice, options, grantExpiry, editing: !!existing,
    canKeep: !!existing?.end,
    changed: choice !== initialChoice || (!existing && preview.starts > initialTime),
    preview, label, resolve,
  }
}

export function TokenLimitsFields({
  validity,
  connections,
  onConnectionsChange,
}: {
  validity: ReturnType<typeof useTokenValidity>
  connections?: number
  onConnectionsChange: (value: number) => void
}) {
  const { t } = useTranslation("automation")
  const { t: sharing } = useTranslation("sharing")
  const { start, setStart, end, setEnd, choice, setChoice, options, grantExpiry, editing, preview } = validity
  const inputClass = "h-9 bg-background text-sm tabular-nums dark:[color-scheme:dark]"
  return (
    <>
      <section className="space-y-2">
        <div className="flex min-h-5 items-center gap-1">
          <h3 className="text-xs font-medium">{t("timeRange")}</h3>
          {grantExpiry && <FormDialogHint ariaLabel={t("expiryHelp")}>{t("expiryHelp")}</FormDialogHint>}
        </div>
        <div className="grid items-center gap-2 sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
          <Input
            aria-label={t("startsAt")}
            type="datetime-local"
            className={inputClass}
            value={start}
            disabled={editing}
            onChange={event => setStart(event.target.value)}
          />
          <span aria-hidden="true" className="hidden text-muted-foreground sm:block">–</span>
          {preview.expires === null ? (
            <Input aria-label={t("columns.expires")} className={inputClass} value={sharing("longLived")} disabled />
          ) : (
            <Input
              aria-label={t("columns.expires")}
              type="datetime-local"
              className={inputClass}
              value={choice === "custom" ? end : localDateTime(preview.expires)}
              aria-invalid={!!preview.error}
              onChange={event => {
                setEnd(event.target.value)
                setChoice("custom")
              }}
            />
          )}
        </div>
      </section>
      <section className="space-y-2">
        <div className="flex min-h-5 items-center justify-between">
          <h3 className="text-xs font-medium">{t("quickSelect")}</h3>
          {validity.canKeep && (
            <Button type="button" variant="link" size="sm" className="h-5 px-0 text-xs"
              disabled={choice === "keep"} onClick={() => setChoice("keep")}>
              {t("edit.keepExpiryShort")}
            </Button>
          )}
        </div>
        <div role="group" aria-label={t("quickSelect")} className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {options.map(option => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant="outline"
              disabled={option.value === "long" && !!grantExpiry}
              aria-pressed={choice === option.value}
              className="h-9 px-2 text-sm tabular-nums aria-pressed:border-primary aria-pressed:bg-primary/10 aria-pressed:text-primary dark:aria-pressed:bg-primary/10"
              onClick={() => setChoice(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </section>
      {connections !== undefined && (
        <label className="block space-y-1.5 text-xs sm:w-1/2">
          <span className="block font-medium">{t("maxConnections")}</span>
          <Input
            type="number"
            min={1}
            max={100}
            value={connections}
            className="h-9 bg-background text-sm tabular-nums"
            onChange={(event) => onConnectionsChange(Number(event.target.value))}
            aria-invalid={!validTokenConnections(connections)}
          />
        </label>
      )}
    </>
  )
}
