import { useState } from "react"
import { useTranslation } from "react-i18next"
import { CalendarClock, Check, Sparkles } from "lucide-react"
import { toast } from "sonner"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { addScheduledTaskDraft } from "@/lib/ai-mcp-preview"

interface GeneratedDraft {
  name: string
  cron: string
  target_scope: string
  mode: "readonly_check" | "script_only"
  command: string
  notify_channel: "inbox" | "feishu" | "telegram"
  notify_only_on_abnormal: boolean
}

function synthesizeScheduleDraft(prompt: string): GeneratedDraft {
  const lower = prompt.toLocaleLowerCase()
  const isFeishu = lower.includes("飞书") || lower.includes("feishu")
  const isTelegram = lower.includes("telegram") || lower.includes("tg")
  const cron = lower.includes("每小时") || lower.includes("hourly")
    ? "0 * * * *"
    : lower.includes("周一") || lower.includes("monday")
      ? "0 9 * * 1"
      : "0 8 * * *"
  const isProd = lower.includes("生产") || lower.includes("prod")
  return {
    name: isProd ? "每日生产环境只读巡检" : "定时系统健康检查",
    cron,
    target_scope: isProd ? "production 环境服务器" : "已授权服务器",
    mode: "readonly_check",
    command: "df -h && free -m && systemctl --failed --no-pager",
    notify_channel: isFeishu ? "feishu" : isTelegram ? "telegram" : "inbox",
    notify_only_on_abnormal: !lower.includes("每次都通知"),
  }
}

export function NLScheduleDialog({
  open,
  onOpenChange,
  onApplyToEditor,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  onApplyToEditor?: (draft: { task_name: string; cron_expression: string; command: string; description: string }) => void
}) {
  const { t } = useTranslation("automationSchedules")
  const [prompt, setPrompt] = useState("")
  const [preview, setPreview] = useState<GeneratedDraft | null>(null)

  const handleGenerate = () => {
    if (!prompt.trim()) return
    setPreview(synthesizeScheduleDraft(prompt.trim()))
  }

  const handleConfirm = () => {
    if (!preview) return
    addScheduledTaskDraft({
      name: preview.name,
      prompt: prompt.trim(),
      cron: preview.cron,
      target_scope: preview.target_scope,
      mode: preview.mode,
      notify_channel: preview.notify_channel,
      notify_only_on_abnormal: preview.notify_only_on_abnormal,
    })
    onApplyToEditor?.({
      task_name: preview.name,
      cron_expression: preview.cron,
      command: preview.command,
      description: prompt.trim(),
    })
    toast.success(t("nlSchedule.applied"))
    setPrompt("")
    setPreview(null)
    onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <div className="flex items-center gap-2">
            <Sparkles className="size-4 text-primary" />
            <DialogTitle className="text-base">{t("nlSchedule.title")}</DialogTitle>
          </div>
          <DialogDescription className="text-xs">{t("nlSchedule.description")}</DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="nl-schedule-prompt" className="text-xs">{t("nlSchedule.promptLabel")}</Label>
            <Textarea
              id="nl-schedule-prompt"
              rows={3}
              value={prompt}
              placeholder={t("nlSchedule.promptPlaceholder")}
              onChange={(event) => {
                setPrompt(event.target.value)
                setPreview(null)
              }}
            />
            <div className="flex justify-end">
              <Button type="button" size="sm" variant="secondary" disabled={!prompt.trim()} onClick={handleGenerate}>
                <CalendarClock className="size-3.5" />
                {t("nlSchedule.generate")}
              </Button>
            </div>
          </div>

          {preview ? (
            <div className="space-y-2.5 rounded-lg border border-divider bg-muted/25 p-3.5 text-xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-medium text-foreground">{preview.name}</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant="secondary" className="font-mono text-[11px] font-normal">{preview.cron}</Badge>
                  <Badge variant="outline" className="text-[11px] font-normal">{t("nlSchedule.readonlyMode")}</Badge>
                </div>
              </div>
              <dl className="grid grid-cols-2 gap-2 text-muted-foreground">
                <div>
                  <dt>{t("nlSchedule.targetScope")}</dt>
                  <dd className="text-foreground">{preview.target_scope}</dd>
                </div>
                <div>
                  <dt>{t("nlSchedule.notifyChannel")}</dt>
                  <dd className="text-foreground">
                    {preview.notify_channel}
                    {preview.notify_only_on_abnormal ? ` · ${t("nlSchedule.onlyAbnormal")}` : ""}
                  </dd>
                </div>
              </dl>
              <pre className="overflow-auto rounded bg-background p-2 font-mono text-[11px] text-foreground">
                {preview.command}
              </pre>
            </div>
          ) : null}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" size="sm" onClick={() => onOpenChange(false)}>
            {t("common:cancel")}
          </Button>
          <Button type="button" size="sm" disabled={!preview} onClick={handleConfirm}>
            <Check className="size-3.5" />
            {t("nlSchedule.confirmApply")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
