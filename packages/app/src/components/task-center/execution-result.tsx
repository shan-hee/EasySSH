import { useMemo, useState } from "react"
import { Check, ChevronDown, Copy } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { useCopyToClipboard } from "@/hooks/use-copy-to-clipboard"
import { formatDurationMs, isTaskActive, TaskStatusPill } from "./task-visuals"
import type { TaskRunStatus } from "./task-center-contracts"
import { Button } from "@/components/ui/button"

interface ServerTargetResult {
  ServerID?: string
  ServerName?: string
  ServerHost?: string
  Status?: string
  ExitCode?: number | null
  Output?: string
  ErrorMessage?: string
  Duration?: number
}

function parseServerTargets(parsed: unknown): ServerTargetResult[] | null {
  if (!Array.isArray(parsed) || parsed.length === 0) return null
  const looksLikeTargets = parsed.every(
    (item) =>
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      ("ServerID" in item || "ServerName" in item || "Status" in item) &&
      ("Output" in item || "ErrorMessage" in item || "ExitCode" in item || "Duration" in item),
  )
  return looksLikeTargets ? (parsed as ServerTargetResult[]) : null
}

function targetStatus(value: unknown): TaskRunStatus {
  switch (value) {
    case "success":
    case "succeeded": return "succeeded"
    case "error":
    case "failed": return "failed"
    case "cancelled":
    case "canceled": return "canceled"
    case "queued":
    case "running":
    case "canceling":
    case "timeout":
    case "partial_success": return value
    default: return "unknown"
  }
}

function safeText(value: unknown) {
  return typeof value === "string" ? value.trim() : ""
}

function TargetOutput({ content }: { content: string }) {
  const { t } = useTranslation("taskCenter")
  const { isCopied, copyToClipboard } = useCopyToClipboard()
  return (
    <div className="relative">
      <Button type="button" variant="ghost" size="icon-sm" className="absolute right-1 top-1 bg-background/90"
        title={t("copyOutput")} aria-label={t("copyOutput")}
        onClick={() => void copyToClipboard(content).catch(() => toast.error(t("copyFailed")))}>
        {isCopied ? <Check className="text-positive" /> : <Copy />}
      </Button>
      <pre tabIndex={0} className="scrollbar-custom max-h-80 overflow-auto whitespace-pre rounded-md bg-muted/60 p-3 pr-11 font-mono text-xs leading-5 [overflow-wrap:anywhere]">
        {content}
      </pre>
    </div>
  )
}

export function ExecutionResult({ raw }: { raw?: string }) {
  const { t } = useTranslation("taskCenter")
  const [targetFilter, setTargetFilter] = useState<"all" | "issues">("all")

  const parsedResult = useMemo(() => {
    if (!raw) return { empty: true as const }
    try {
      return { empty: false as const, parsed: JSON.parse(raw) as unknown }
    } catch {
      return { empty: false as const, text: raw }
    }
  }, [raw])

  if (parsedResult.empty) return null
  if ("text" in parsedResult) {
    return (
      <TargetOutput content={parsedResult.text ?? ""} />
    )
  }

  const parsed = parsedResult.parsed
  const serverTargets = parseServerTargets(parsed)

  if (serverTargets) {
    const targets = serverTargets.map((target, index) => ({ target, index, status: targetStatus(target.Status) }))
    const issueTargets = targets.filter(({ status }) => status !== "succeeded" && !isTaskActive(status))
    const filter = targetFilter === "issues" && issueTargets.length ? "issues" : "all"
    const visibleTargets = filter === "issues" ? issueTargets : targets

    return (
      <section className="space-y-2 text-sm" aria-label={t("serverResultsTitle")}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="text-sm font-semibold">
            {t("serverResultsTitle")}
            <span className="ml-2 text-xs font-medium tabular-nums text-muted-foreground">{targets.length}</span>
          </h3>
          {issueTargets.length > 0 && (
            <div className="flex flex-wrap items-center gap-0.5">
              <Button type="button" size="sm" variant={filter === "all" ? "secondary" : "ghost"}
                aria-pressed={filter === "all"} className="h-8 px-2 text-xs" onClick={() => setTargetFilter("all")}>
                {t("filterAll")}
              </Button>
              <Button type="button" size="sm" variant={filter === "issues" ? "secondary" : "ghost"}
                aria-pressed={filter === "issues"} className="h-8 px-2 text-xs" onClick={() => setTargetFilter("issues")}>
                {t("filterOnlyFailed")}<span className="tabular-nums text-muted-foreground">{issueTargets.length}</span>
              </Button>
            </div>
          )}
        </div>

        <ul className="divide-y divide-divider border-y border-divider">
          {visibleTargets.map(({ target, index, status }) => {
            const host = safeText(target.ServerHost)
            const name = safeText(target.ServerName)
            const id = safeText(target.ServerID)
            const error = safeText(target.ErrorMessage)
            const output = typeof target.Output === "string" && target.Output.trim() ? target.Output : ""
            const hasContent = Boolean(error || output)
            const exitCode = target.ExitCode
            const duration = typeof target.Duration === "number" && target.Duration > 0 ? formatDurationMs(target.Duration) : ""
            const identity = name || host || id || t("targetNumber", { number: index + 1 })
            const distinctHost = name && host && name.toLowerCase() !== host.toLowerCase()
            const summary = (
              <>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium" title={identity}>{identity}</span>
                  {distinctHost && <span className="block truncate font-mono text-xs text-muted-foreground" title={host}>{host}</span>}
                </span>
                <span className="flex shrink-0 flex-wrap items-center justify-end gap-x-2.5 gap-y-0.5">
                  {typeof exitCode === "number" && Number.isFinite(exitCode) && (exitCode !== 0 || status !== "succeeded") && (
                    <span className="tabular-nums text-muted-foreground">{t("exitCodeValue", { code: exitCode })}</span>
                  )}
                  {duration && <span className="hidden whitespace-nowrap tabular-nums text-muted-foreground sm:inline">{duration}</span>}
                  <TaskStatusPill status={status} t={t} compact />
                </span>
              </>
            )
            const rowClass = "flex min-h-10 items-center gap-2 px-1.5 py-1.5 text-xs"
            return (
              <li key={id + ":" + index}>
                {hasContent ? (
                  <details className="group">
                    <summary className={rowClass + " cursor-pointer list-none rounded-md hover:bg-surface-hover [&::-webkit-details-marker]:hidden"}>
                      {summary}
                      <ChevronDown aria-hidden className="size-3.5 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="space-y-2 px-1.5 pt-1 pb-2.5 [overflow-wrap:anywhere]">
                      {error && <p className="rounded-md border-l-2 border-negative/35 bg-negative/5 px-2.5 py-1.5 text-xs text-negative">{error}</p>}
                      {output && <TargetOutput content={output} />}
                    </div>
                  </details>
                ) : <div className={rowClass + " pr-7"}>{summary}</div>}
              </li>
            )
          })}
        </ul>
        {visibleTargets.length === 1 && !safeText(visibleTargets[0].target.ErrorMessage) && !safeText(visibleTargets[0].target.Output) && (
          <p className="text-xs text-muted-foreground">{t("emptyOutput")}</p>
        )}

        <details className="group">
          <summary className="flex cursor-pointer list-none items-center gap-1 text-xs text-muted-foreground hover:text-foreground"><ChevronDown className="size-3.5 -rotate-90 group-open:rotate-0" />{t("rawResultTitle", { defaultValue: "查看原始 JSON" })}</summary>
          <pre className="mt-2 max-h-60 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-3 font-mono text-xs">
            {JSON.stringify(parsed, null, 2)}
          </pre>
        </details>
      </section>
    )
  }

  const root =
    parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, unknown>)
      : {}
  const details =
    root.details && typeof root.details === "object"
      ? (root.details as Record<string, unknown>)
      : root
  const paths = [
    "success_paths",
    "failed_paths",
    "unresolved_paths",
    "effects",
  ] as const
  const structured =
    paths.some((k) => Array.isArray(details[k])) || !!details.effects
  return (
    <div className="space-y-3 text-sm">
      {structured && (
        <p className="text-muted-foreground">{t("partialEffectsHint")}</p>
      )}
      {paths.map((k) =>
        Array.isArray(details[k]) && (details[k] as unknown[]).length > 0 ? (
          <details key={k} open={k !== "effects"}>
            <summary className="cursor-pointer">
              {t(k)} · {(details[k] as unknown[]).length}
            </summary>
            <pre className="max-h-56 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">
              {JSON.stringify(details[k], null, 2)}
            </pre>
          </details>
        ) : null,
      )}
      {details.effects && !Array.isArray(details.effects) ? (
        <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-muted p-3 text-xs">
          {JSON.stringify(details.effects, null, 2)}
        </pre>
      ) : null}
      <details open={!structured}>
        <summary className="cursor-pointer">{t("resultTitle")}</summary>
        <pre className="max-h-72 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-3 text-xs">
          {JSON.stringify(parsed, null, 2)}
        </pre>
      </details>
    </div>
  )
}
