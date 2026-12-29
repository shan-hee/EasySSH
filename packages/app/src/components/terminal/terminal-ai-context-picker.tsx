import { useState } from "react"
import { Activity, BookOpen, FolderOpen, ListPlus, ScrollText, TextSelect } from "lucide-react"
import { useTranslation } from "react-i18next"

import type { ComposerContextReference, ComposerContextReferenceKind } from "@/components/ai-agent/composer"
import { Button } from "@/components/ui/button"
import { TooltipIconButton } from "@/components/assistant-ui/elements/tooltip-icon-button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { toast } from "@/components/ui/sonner"
import type { WorkspaceOpsContextApi } from "@/lib/session/workspace"
import { useMonitorStore } from "@/stores/monitor-store"
import { useTerminalStore } from "@/stores/terminal-store"
import type { TerminalSession } from "./types"

const TERMINAL_SELECTION_LIMIT = 12_000
const TERMINAL_OUTPUT_LIMIT = 20_000
const TERMINAL_OUTPUT_LINES = 80
const OPS_CONTEXT_LIMIT = 16_000

function createReference(kind: ComposerContextReferenceKind, label: string, content: string): ComposerContextReference {
  return {
    id: `${kind}-${Date.now()}`,
    kind,
    label,
    content,
  }
}

function getRecentTerminalOutput(sessionId: string) {
  const terminal = useTerminalStore.getState().getTerminal(sessionId)?.terminal
  if (!terminal) return ""
  const buffer = terminal.buffer.active
  const start = Math.max(0, buffer.length - TERMINAL_OUTPUT_LINES)
  const lines: string[] = []
  for (let index = start; index < buffer.length; index += 1) {
    const line = buffer.getLine(index)?.translateToString(true)
    if (line !== undefined) lines.push(line)
  }
  return lines.join("\n").trim().slice(-TERMINAL_OUTPUT_LIMIT)
}

export function TerminalAIContextPicker({
  disabled,
  onAdd,
  session,
  opsContext,
}: {
  disabled?: boolean
  onAdd: (reference: ComposerContextReference) => void
  session: TerminalSession
  opsContext?: WorkspaceOpsContextApi
}) {
  const { t } = useTranslation("aiAssistant")
  const [open, setOpen] = useState(false)
  const [loadingOpsContext, setLoadingOpsContext] = useState(false)

  const add = async (kind: ComposerContextReferenceKind) => {
    if (kind === "ops-context") {
      if (!opsContext || !session.serverId || loadingOpsContext) return
      setLoadingOpsContext(true)
      try {
        const res = await opsContext.getForServer(session.serverId)
        const content = (res.items ?? [])
          .filter((item) => item.content_markdown.trim().length > 0)
          .map((item) => `### ${item.scope_type} (v${item.version})\n${item.content_markdown.trim()}`)
          .join("\n\n")
          .slice(0, OPS_CONTEXT_LIMIT)
        if (!content) {
          toast.info(t("contextUnavailable"))
          return
        }
        onAdd(createReference("ops-context", t("contextOpsProfile"), content))
        setOpen(false)
      } catch {
        toast.info(t("contextUnavailable"))
      } finally {
        setLoadingOpsContext(false)
      }
      return
    }

    const terminalState = useTerminalStore.getState().getTerminal(session.id)
    const metrics = kind === "monitor-snapshot" && session.serverId
      ? useMonitorStore.getState().getMetrics(session.serverId)
      : undefined
    const reference = kind === "terminal-selection"
      ? {
          content: terminalState?.terminal.getSelection().trim().slice(0, TERMINAL_SELECTION_LIMIT) ?? "",
          label: t("contextTerminalSelection"),
        }
      : kind === "terminal-output"
        ? { content: getRecentTerminalOutput(session.id), label: t("contextRecentOutput") }
        : kind === "working-directory"
          ? { content: terminalState?.cwd?.trim() ?? "", label: t("contextWorkingDirectory") }
          : {
              content: metrics ? JSON.stringify(metrics, null, 2) : "",
              label: t("contextMonitorSnapshot"),
            }

    if (!reference.content) {
      toast.info(t("contextUnavailable"))
      return
    }
    onAdd(createReference(kind, reference.label, reference.content))
    setOpen(false)
  }

  const options: { kind: ComposerContextReferenceKind; label: string; icon: typeof TextSelect }[] = [
    { kind: "terminal-selection", label: t("contextTerminalSelection"), icon: TextSelect },
    { kind: "terminal-output", label: t("contextRecentOutput"), icon: ScrollText },
    { kind: "working-directory", label: t("contextWorkingDirectory"), icon: FolderOpen },
    { kind: "monitor-snapshot", label: t("contextMonitorSnapshot"), icon: Activity },
    ...(opsContext && session.serverId
      ? [{ kind: "ops-context" as const, label: t("contextOpsProfile"), icon: BookOpen }]
      : []),
  ]

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <TooltipIconButton
          type="button"
          className="size-8 rounded-md"
          disabled={disabled}
          tooltip={t("addContext")}
        >
          <ListPlus className="size-3.5" />
        </TooltipIconButton>
      </PopoverTrigger>
      <PopoverContent align="start" side="top" className="w-64 p-1.5">
        <div className="px-2 py-1.5 text-xs font-medium text-muted-foreground">{t("addContext")}</div>
        {options.map((option) => (
          <Button
            key={option.kind}
            type="button"
            variant="ghost"
            disabled={option.kind === "ops-context" && loadingOpsContext}
            className="h-9 w-full justify-start gap-2 px-2 text-sm font-normal"
            onClick={() => void add(option.kind)}
          >
            <option.icon className="size-4 text-muted-foreground" />
            {option.label}
          </Button>
        ))}
        <p className="px-2 pb-1 pt-2 text-[11px] leading-4 text-muted-foreground">{t("contextPrivacyHint")}</p>
      </PopoverContent>
    </Popover>
  )
}
