import { useEffect, useMemo, useState } from "react"
import { useTranslation } from "react-i18next"
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  CircleStop,
  Clock,
  Copy,
  FileCode2,
  FilePen,
  FolderPlus,
  Loader2,
  ShieldAlert,
  Terminal,
  Trash2,
  XCircle,
} from "lucide-react"
import { toast } from "@easyssh/app/desktop"
import { ListScroll } from "@easyssh/app/components/ui/scroll-area"
import { Button } from "@easyssh/app/components/ui/button"
import { Badge } from "@easyssh/app/components/ui/badge"
import { Kbd } from "@easyssh/app/components/ui/kbd"
import { Progress } from "@easyssh/app/components/ui/progress"
import { Tooltip, TooltipContent, TooltipTrigger } from "@easyssh/app/components/ui/tooltip"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@easyssh/app/components/ui/dialog"
import { LogTimestamp } from "@easyssh/app/components/logs/log-table-parts"
import { UnifiedDiffView } from "@easyssh/app/components/ai-mcp/unified-diff-view"
import { buildUnifiedDiff } from "@easyssh/app/lib/ai-mcp-preview"
import { useCopyToClipboard } from "@easyssh/app/hooks/use-copy-to-clipboard"
import { formatBytesString } from "@easyssh/app/lib/format-utils"
import { cn } from "@easyssh/app/lib/utils"
import type {
  DesktopMCPApprovalRequest,
  MCPApprovalOperationType,
} from "../adapters/desktop-mcp-api"
import { formatCountdownSeconds } from "./mcp-helpers"
import { useDesktopMCPApprovals } from "./mcp-approval-context"

function operationIcon(type: MCPApprovalOperationType) {
  switch (type) {
    case "command":
      return Terminal
    case "file_write":
    case "file_edit":
      return FilePen
    case "file_mkdir":
      return FolderPlus
    case "file_delete":
      return Trash2
    case "script":
      return FileCode2
    case "task_cancel":
      return CircleStop
    default:
      return ShieldAlert
  }
}

export function MCPApprovalDialog() {
  const { t } = useTranslation("desktopMcp", { useSuspense: false })
  const {
    requests,
    dialogOpen,
    selectedRequestId,
    submittingId,
    deferApprovals,
    selectRequest,
    dismissResolvedRequest,
    submitDecision,
  } = useDesktopMCPApprovals()

  const [now, setNow] = useState(() => Date.now())

  useEffect(() => {
    if (!dialogOpen || requests.length === 0) return
    setNow(Date.now())
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [dialogOpen, requests.length])

  const activeIndex = useMemo(() => {
    const idx = requests.findIndex((item) => item.id === selectedRequestId)
    return idx >= 0 ? idx : 0
  }, [requests, selectedRequestId])

  const activeRequest = requests[activeIndex] ?? null

  // Keyboard shortcuts while the approval dialog is open:
  // ArrowLeft / ArrowRight to switch queue items; Ctrl/Cmd + Enter to allow once.
  useEffect(() => {
    if (!dialogOpen || !activeRequest) return
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.isComposing || event.keyCode === 229) return
      const target = event.target as HTMLElement | null
      const inEditable = Boolean(
        target && (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.tagName === "PRE"),
      )
      if (!inEditable && !event.metaKey && !event.ctrlKey && !event.altKey && requests.length > 1) {
        if (event.key === "ArrowLeft" && activeIndex > 0) {
          event.preventDefault()
          selectRequest(requests[activeIndex - 1].id)
          return
        }
        if (event.key === "ArrowRight" && activeIndex < requests.length - 1) {
          event.preventDefault()
          selectRequest(requests[activeIndex + 1].id)
          return
        }
      }
      if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
        const expired =
          activeRequest.status !== "pending" ||
          (Number.isFinite(Date.parse(activeRequest.expires_at)) && Date.parse(activeRequest.expires_at) <= Date.now())
        if (!expired && submittingId !== activeRequest.id) {
          event.preventDefault()
          void submitDecision(activeRequest.id, "allow_once")
        }
      }
    }
    window.addEventListener("keydown", handleKeyDown)
    return () => window.removeEventListener("keydown", handleKeyDown)
  }, [activeIndex, activeRequest, dialogOpen, requests, selectRequest, submitDecision, submittingId])

  if (!activeRequest) return null

  const requestedAtMs = Date.parse(activeRequest.requested_at)
  const expiresAtMs = Date.parse(activeRequest.expires_at)
  const hasValidExpiry = Number.isFinite(expiresAtMs)
  const remainingSec = hasValidExpiry ? Math.max(0, Math.ceil((expiresAtMs - now) / 1000)) : null
  const totalSec =
    hasValidExpiry && Number.isFinite(requestedAtMs) && expiresAtMs > requestedAtMs
      ? Math.max(1, Math.round((expiresAtMs - requestedAtMs) / 1000))
      : null
  const progressPercent =
    remainingSec !== null && totalSec !== null
      ? Math.min(100, Math.max(0, Math.round((remainingSec / totalSec) * 100)))
      : 100

  const effectiveStatus =
    activeRequest.status === "pending" && remainingSec === 0
      ? "timed_out"
      : activeRequest.status
  const isPending = effectiveStatus === "pending"
  const isSubmitting = submittingId === activeRequest.id
  const nextPending = requests.find(
    (item) => item.id !== activeRequest.id && item.status === "pending",
  )

  const OpIcon = operationIcon(activeRequest.operation_type)
  const toolLabel = t(`tools.names.${activeRequest.tool_name}`, {
    defaultValue: activeRequest.tool_name,
  })
  // D4: session-level allow is strictly restricted to fixed-version script executions.
  const supportsSessionAllow =
    activeRequest.supports_session_allow ?? activeRequest.operation_type === "script"

  return (
    <Dialog
      open={dialogOpen}
      onOpenChange={(open) => {
        if (!open && !isSubmitting) {
          deferApprovals()
        }
      }}
    >
      <DialogContent
        showCloseButton={!isSubmitting}
        dismissOnEscape={!isSubmitting}
        className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl [--wails-draggable:no-drag]"
      >
        {/* Header */}
        <DialogHeader className="shrink-0 border-b border-divider px-6 py-4 pr-12">
          <div className="flex items-start gap-3">
            <span
              className={cn(
                "mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md",
                activeRequest.risk_level === "high"
                  ? "bg-negative/10 text-negative"
                  : "bg-caution/10 text-caution",
              )}
            >
              <OpIcon className="size-4" />
            </span>
            <div className="min-w-0 flex-1 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <DialogTitle className="text-base">{t("approval.title")}</DialogTitle>
                {activeRequest.risk_level === "high" ? (
                  <Badge variant="error" className="h-5 px-1.5 text-[11px] font-normal">
                    {t("approval.highRisk")}
                  </Badge>
                ) : null}
                {isPending && remainingSec !== null ? (
                  <span
                    className={cn(
                      "inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-mono text-xs tabular-nums",
                      remainingSec <= 10
                        ? "bg-negative/10 text-negative"
                        : remainingSec <= 30
                          ? "bg-caution/10 text-caution"
                          : "bg-muted text-muted-foreground",
                    )}
                  >
                    <Clock className="size-3" />
                    {t("approval.remaining", { time: formatCountdownSeconds(remainingSec) })}
                  </span>
                ) : effectiveStatus === "timed_out" ? (
                  <Badge variant="error" className="h-5 px-1.5 text-[11px] font-normal">
                    {t("approval.expired")}
                  </Badge>
                ) : effectiveStatus === "canceled" ? (
                  <Badge variant="secondary" className="h-5 px-1.5 text-[11px] font-normal">
                    {t("approval.canceled")}
                  </Badge>
                ) : null}
              </div>
              <DialogDescription className="mt-0.5 truncate text-xs">
                {activeRequest.summary || toolLabel}
              </DialogDescription>
            </div>
          </div>

          {isPending && remainingSec !== null ? (
            <Progress
              value={progressPercent}
              className="mt-3 h-1"
              indicatorClassName={
                remainingSec <= 10
                  ? "bg-negative"
                  : remainingSec <= 30
                    ? "bg-caution"
                    : undefined
              }
            />
          ) : null}
        </DialogHeader>

        {/* Multi-request queue switcher */}
        {requests.length > 1 ? (
          <div className="flex shrink-0 items-center gap-2 border-b border-divider bg-muted/25 px-5 py-2">
            <span className="shrink-0 text-xs font-medium tabular-nums text-muted-foreground">
              {t("approval.queueCount", {
                current: activeIndex + 1,
                total: requests.length,
              })}
            </span>
            <div className="flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto scrollbar-custom">
              {requests.map((item) => {
                const selected = item.id === activeRequest.id
                const itemExpired =
                  item.status === "timed_out" ||
                  (item.status === "pending" && Date.parse(item.expires_at) <= now)
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => selectRequest(item.id)}
                    className={cn(
                      "inline-flex shrink-0 items-center gap-1.5 rounded-md border px-2 py-1 text-xs transition-colors",
                      selected
                        ? "border-primary bg-background font-medium text-foreground shadow-2xs"
                        : "border-transparent bg-transparent text-muted-foreground hover:bg-surface-hover hover:text-foreground",
                    )}
                  >
                    <span
                      className={cn(
                        "size-1.5 rounded-full",
                        itemExpired || item.status === "canceled"
                          ? "bg-muted-foreground/50"
                          : item.risk_level === "high"
                            ? "bg-negative"
                            : "bg-caution",
                      )}
                    />
                    <span className="max-w-28 truncate">{item.client_name}</span>
                    <span className="font-mono text-[11px] opacity-75">{item.tool_name}</span>
                  </button>
                )
              })}
            </div>
            <div className="flex shrink-0 items-center gap-0.5">
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                disabled={activeIndex <= 0}
                aria-label="Previous request"
                onClick={() => {
                  if (activeIndex > 0) selectRequest(requests[activeIndex - 1].id)
                }}
              >
                <ChevronLeft className="size-3.5" />
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="icon-sm"
                className="size-7"
                disabled={activeIndex >= requests.length - 1}
                aria-label="Next request"
                onClick={() => {
                  if (activeIndex < requests.length - 1) selectRequest(requests[activeIndex + 1].id)
                }}
              >
                <ChevronRight className="size-3.5" />
              </Button>
            </div>
          </div>
        ) : null}

        {/* Body */}
        <ListScroll className="flex-1" contentClassName="space-y-4 px-6 py-4">
          {/* Terminal status banner */}
          {effectiveStatus === "timed_out" ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-destructive/25 bg-destructive/[0.06] px-3.5 py-2.5 text-xs text-destructive"
            >
              <Clock className="mt-0.5 size-4 shrink-0" />
              <span>{t("approval.timedOutBanner")}</span>
            </div>
          ) : effectiveStatus === "canceled" ? (
            <div
              role="status"
              className="flex items-start gap-2.5 rounded-md border border-divider bg-muted/50 px-3.5 py-2.5 text-xs text-muted-foreground"
            >
              <XCircle className="mt-0.5 size-4 shrink-0" />
              <span>{activeRequest.cancel_reason || t("approval.canceledBanner")}</span>
            </div>
          ) : null}

          {/* Core metadata */}
          <dl className="grid grid-cols-2 gap-x-6 gap-y-3 rounded-lg bg-muted/30 p-3.5 text-xs">
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("approval.fields.client")}</dt>
              <dd className="mt-0.5 flex items-center gap-1.5 font-medium text-foreground">
                <span className="truncate">{activeRequest.client_name}</span>
                {activeRequest.client_app ? (
                  <Badge variant="outline" className="h-4 px-1.5 text-[10px] font-normal">
                    {t(`setup.clients.${activeRequest.client_app}`)}
                  </Badge>
                ) : null}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("approval.fields.server")}</dt>
              <dd className="mt-0.5 min-w-0">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="truncate font-medium text-foreground">
                    {activeRequest.server_name || activeRequest.server_id || "—"}
                  </span>
                </div>
                {activeRequest.server_target ? (
                  <span className="block truncate font-mono text-[11px] text-muted-foreground">
                    {activeRequest.server_target}
                  </span>
                ) : null}
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("approval.fields.operation")}</dt>
              <dd className="mt-0.5 flex flex-wrap items-center gap-1.5">
                <span className="font-medium text-foreground">{toolLabel}</span>
                <code className="font-mono text-[11px] text-muted-foreground">
                  {activeRequest.tool_name}
                </code>
              </dd>
            </div>
            <div className="min-w-0">
              <dt className="text-muted-foreground">{t("approval.fields.requestedAt")}</dt>
              <dd className="mt-0.5 text-foreground">
                <LogTimestamp value={activeRequest.requested_at} inline />
              </dd>
            </div>
          </dl>

          {/* Operation reason */}
          {activeRequest.reason ? (
            <div className="rounded-md border border-divider bg-muted/25 px-3.5 py-2.5 text-xs">
              <span className="font-medium text-muted-foreground">{t("approval.fields.reason")}: </span>
              <span className="text-foreground">{activeRequest.reason}</span>
            </div>
          ) : null}

          {/* Payload details */}
          <ApprovalPayloadView request={activeRequest} />
        </ListScroll>

        {/* Footer */}
        <DialogFooter className="shrink-0 flex-row flex-wrap items-center justify-between gap-2 border-t border-divider px-5 py-3 sm:justify-between">
          {isPending ? (
            <>
              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={deferApprovals}
                >
                  <span>{t("approval.actions.defer")}</span>
                  <Kbd className="hidden sm:inline-flex">Esc</Kbd>
                </Button>
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => void submitDecision(activeRequest.id, "deny")}
                >
                  {isSubmitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  {t("approval.actions.deny")}
                </Button>
              </div>
              <div className="flex items-center gap-2">
                {supportsSessionAllow ? (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={isSubmitting}
                        onClick={() => void submitDecision(activeRequest.id, "allow_session")}
                      >
                        {t("approval.actions.allowSession")}
                      </Button>
                    </TooltipTrigger>
                    <TooltipContent side="top" className="max-w-xs">
                      {t("approval.actions.allowSessionHint")}
                    </TooltipContent>
                  </Tooltip>
                ) : null}
                <Button
                  type="button"
                  size="sm"
                  disabled={isSubmitting}
                  onClick={() => void submitDecision(activeRequest.id, "allow_once")}
                >
                  {isSubmitting ? <Loader2 className="size-3.5 animate-spin" /> : null}
                  <span>{t("approval.actions.allowOnce")}</span>
                  <Kbd className="hidden border-primary-foreground/25 bg-primary-foreground/15 text-primary-foreground sm:inline-flex">
                    Ctrl+↵
                  </Kbd>
                </Button>
              </div>
            </>
          ) : (
            <div className="ml-auto flex items-center gap-2">
              {nextPending ? (
                <Button
                  type="button"
                  size="sm"
                  onClick={() => dismissResolvedRequest(activeRequest.id)}
                >
                  {t("approval.actions.nextPending")}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => dismissResolvedRequest(activeRequest.id)}
                >
                  {t("approval.actions.dismiss")}
                </Button>
              )}
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ApprovalCodeBlock({
  title,
  value,
  meta,
}: {
  title: string
  value: string
  meta?: string
}) {
  const { t } = useTranslation("desktopMcp", { useSuspense: false })
  const { isCopied, copyToClipboard } = useCopyToClipboard({ copiedDuration: 1500 })

  return (
    <section className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <h3 className="text-xs font-medium text-foreground">{title}</h3>
          {meta ? <span className="font-mono text-[11px] text-muted-foreground">{meta}</span> : null}
        </div>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          className="size-7"
          aria-label={t("setup.copyConfig")}
          title={t("setup.copyConfig")}
          onClick={() => {
            void copyToClipboard(value).catch(() => toast.error(t("setup.copyFailed")))
          }}
        >
          {isCopied ? <Check className="size-3.5 text-positive" /> : <Copy className="size-3.5" />}
        </Button>
      </div>
      <pre
        tabIndex={0}
        className="scrollbar-custom max-h-60 overflow-auto whitespace-pre-wrap rounded-md bg-surface-hover p-3 font-mono text-xs leading-5 text-foreground [overflow-wrap:anywhere]"
      >
        {value}
      </pre>
    </section>
  )
}

function ApprovalPayloadView({ request }: { request: DesktopMCPApprovalRequest }) {
  const { t } = useTranslation("desktopMcp", { useSuspense: false })
  const { payload, operation_type } = request

  if (operation_type === "command" && payload.command) {
    return (
      <div className="space-y-3">
        {payload.working_dir ? (
          <div className="flex items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("approval.fields.workingDir")}:</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
              {payload.working_dir}
            </code>
          </div>
        ) : null}
        <ApprovalCodeBlock title={t("approval.sections.command")} value={payload.command} />
      </div>
    )
  }

  if (operation_type === "file_write" || operation_type === "file_edit") {
    const computedDiff =
      payload.diff ||
      (payload.previous_content !== undefined && payload.content !== undefined
        ? buildUnifiedDiff(payload.previous_content, payload.content, payload.path || "file")
        : "")
    return (
      <div className="space-y-3">
        {payload.path ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("approval.fields.path")}:</span>
            <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground [overflow-wrap:anywhere]">
              {payload.path}
            </code>
            <Badge variant={payload.overwrite || operation_type === "file_edit" ? "warning" : "secondary"} className="h-5 font-normal">
              {t(payload.overwrite || operation_type === "file_edit" ? "approval.flags.overwrite" : "approval.flags.newFile")}
            </Badge>
            {typeof payload.bytes === "number" ? (
              <span className="font-mono text-muted-foreground tabular-nums">
                {formatBytesString(payload.bytes)}
              </span>
            ) : null}
          </div>
        ) : null}
        {computedDiff ? (
          <UnifiedDiffView
            title={t("approval.sections.fileDiff")}
            diff={computedDiff}
            copyLabel={t("setup.copyConfig")}
            copyFailedLabel={t("setup.copyFailed")}
          />
        ) : payload.content !== undefined ? (
          <ApprovalCodeBlock title={t("approval.sections.fileContent")} value={payload.content} />
        ) : null}
      </div>
    )
  }

  if (operation_type === "docker_action") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">{t("approval.fields.container")}:</span>
        <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground">
          {payload.container_name || payload.container_id || "—"}
        </code>
        {payload.docker_action ? (
          <Badge variant={payload.docker_action === "remove" ? "error" : "warning"} className="h-5 font-normal">
            {payload.docker_action}
          </Badge>
        ) : null}
      </div>
    )
  }

  if (operation_type === "file_transfer") {
    return (
      <div className="space-y-1.5 text-xs">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t("approval.fields.sourcePath")}:</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground [overflow-wrap:anywhere]">
            {payload.source_path || payload.path || "—"}
          </code>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-muted-foreground">{t("approval.fields.targetPath")}:</span>
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-foreground [overflow-wrap:anywhere]">
            {payload.target_server_name ? `${payload.target_server_name}:` : ""}
            {payload.target_path || "—"}
          </code>
        </div>
      </div>
    )
  }

  if (operation_type === "file_mkdir") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">{t("approval.fields.path")}:</span>
        <code className="rounded bg-muted px-2 py-1 font-mono text-foreground [overflow-wrap:anywhere]">
          {payload.path || "—"}
        </code>
        {payload.recursive ? (
          <Badge variant="secondary" className="h-5 font-normal">
            {t("approval.flags.recursive")}
          </Badge>
        ) : null}
      </div>
    )
  }

  if (operation_type === "file_delete") {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-muted-foreground">{t("approval.fields.path")}:</span>
          <code className="rounded bg-muted px-2 py-1 font-mono text-foreground [overflow-wrap:anywhere]">
            {payload.path || "—"}
          </code>
          {payload.is_directory ? (
            <Badge variant="error" className="h-5 font-normal">
              {t("approval.flags.directory")}
            </Badge>
          ) : null}
          {payload.recursive ? (
            <Badge variant="error" className="h-5 font-normal">
              {t("approval.flags.recursive")}
            </Badge>
          ) : null}
        </div>
        <div className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive/[0.06] px-3 py-2 text-xs text-destructive">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" />
          <span>{t("approval.deleteWarning")}</span>
        </div>
      </div>
    )
  }

  if (operation_type === "script") {
    const paramEntries = Object.entries(payload.script_params ?? {})
    return (
      <div className="space-y-3">
        {payload.script_name ? (
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="text-muted-foreground">{t("approval.fields.script")}:</span>
            <span className="font-medium text-foreground">{payload.script_name}</span>
            {payload.script_version ? (
              <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {payload.script_version}
              </code>
            ) : null}
          </div>
        ) : null}
        {paramEntries.length > 0 ? (
          <div className="space-y-1.5">
            <span className="text-xs font-medium text-muted-foreground">
              {t("approval.fields.params")}
            </span>
            <div className="divide-y divide-divider rounded-md border border-divider text-xs">
              {paramEntries.map(([key, val]) => (
                <div key={key} className="grid grid-cols-[minmax(6rem,auto)_minmax(0,1fr)] gap-3 px-3 py-1.5">
                  <span className="font-mono text-muted-foreground">{key}</span>
                  <span className="break-all font-mono text-foreground">{val}</span>
                </div>
              ))}
            </div>
          </div>
        ) : null}
        {payload.script_content ? (
          <ApprovalCodeBlock
            title={t("approval.sections.scriptContent")}
            value={payload.script_content}
          />
        ) : null}
      </div>
    )
  }

  if (operation_type === "task_cancel") {
    return (
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">{t("approval.fields.task")}:</span>
        <span className="font-medium text-foreground">
          {payload.task_title || payload.task_id || "—"}
        </span>
        {payload.task_id ? (
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
            {payload.task_id}
          </code>
        ) : null}
      </div>
    )
  }

  if (payload.raw_arguments && Object.keys(payload.raw_arguments).length > 0) {
    return (
      <ApprovalCodeBlock
        title={t("approval.sections.arguments")}
        value={JSON.stringify(payload.raw_arguments, null, 2)}
      />
    )
  }

  return null
}
