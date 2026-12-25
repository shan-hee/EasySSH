import { useState, type FormEvent } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogHint,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Badge } from "@/components/ui/badge"
import { Switch } from "@/components/ui/switch"
import { CalendarClock, Clock, Download, FileCode2, FileText, Loader2, Upload } from "lucide-react"
import type { ScheduledTaskType, Server as ApiServer, Script } from "@/lib/api"
import { ServerTagSelector } from "./server-tag-selector"

export type ScheduledTaskDialogTask = {
  task_name: string
  description: string
  task_type: ScheduledTaskType
  command: string
  script_id: string | null
  cron_expression: string
  timezone: string
  enabled: boolean
  server_ids: string[]
  sftp_server_id: string
  sftp_source_path: string
  sftp_target_path: string
  sftp_retention_days: number
  sftp_upload_file: File | null
  sftp_staged_job_id: string
}

type ScheduledTaskDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  mode: "create" | "edit"
  task: ScheduledTaskDialogTask
  onTaskChange: (task: ScheduledTaskDialogTask) => void
  servers: ApiServer[]
  scripts: Script[]
  onSubmit: () => void
  saving: boolean
  loading: boolean
  loadError: boolean
  onRetry: () => void
  onOpenScriptLibrary: () => void
  t: (key: string) => string
}

const CRON_PRESETS = [
  { labelKey: "cronPresetEvery30m", value: "*/30 * * * *" },
  { labelKey: "cronPresetHourly", value: "0 * * * *" },
  { labelKey: "cronPresetDaily2am", value: "0 2 * * *" },
  { labelKey: "cronPresetWeeklyMon", value: "0 3 * * 1" },
] as const

const BASE_TIMEZONES = [
  { value: "Asia/Shanghai", labelKey: "timezoneAsiaShanghai" },
  { value: "Asia/Hong_Kong", label: "Asia/Hong_Kong (UTC+8)" },
  { value: "Asia/Tokyo", label: "Asia/Tokyo (UTC+9)" },
  { value: "UTC", labelKey: "timezoneUTC" },
  { value: "America/New_York", labelKey: "timezoneAmericaNewYork" },
  { value: "America/Los_Angeles", label: "America/Los_Angeles (UTC-8)" },
  { value: "Europe/London", labelKey: "timezoneEuropeLondon" },
  { value: "Europe/Paris", label: "Europe/Paris (UTC+1)" },
] as const

export function ScheduledTaskDialog({
  open,
  onOpenChange,
  mode,
  task,
  onTaskChange: update,
  saving,
  loading,
  loadError,
  onRetry,
  servers,
  scripts,
  onSubmit,
  onOpenScriptLibrary,
  t,
}: ScheduledTaskDialogProps) {
  const [currentTab, setCurrentTab] = useState("content")
  const [error, setError] = useState("")

  const onTaskChange = (value: ScheduledTaskDialogTask) => {
    if (saving) return
    setError("")
    update(value)
  }

  const isSftpTask = task.task_type === "sftp_upload" || task.task_type === "sftp_download"
  const selectedScript = task.script_id ? scripts.find((s) => s.id === task.script_id) ?? null : null
  const hasCustomTimezone = Boolean(task.timezone && !BASE_TIMEZONES.some((tz) => tz.value === task.timezone))

  const sftpRetentionValid =
    Number.isInteger(task.sftp_retention_days) &&
    task.sftp_retention_days >= 1 &&
    task.sftp_retention_days <= 30

  const contentReady =
    Boolean(task.task_name.trim()) &&
    (task.task_type === "command"
      ? Boolean(task.command.trim())
      : task.task_type === "script"
        ? Boolean(selectedScript)
        : task.task_type === "sftp_upload"
          ? servers.some((s) => s.id === task.sftp_server_id) &&
            Boolean(task.sftp_target_path.trim()) &&
            Boolean(task.sftp_upload_file || task.sftp_staged_job_id) &&
            sftpRetentionValid
          : servers.some((s) => s.id === task.sftp_server_id) &&
            Boolean(task.sftp_source_path.trim()) &&
            sftpRetentionValid)

  const serversReady =
    isSftpTask ||
    (task.server_ids.length > 0 && task.server_ids.every((id) => servers.some((s) => s.id === id)))
  const cronValid = task.cron_expression.trim().split(/\s+/).length === 5
  const scheduleReady = serversReady && cronValid

  // Only show "Next" when creating on Tab 1 and Tab 2 still needs input.
  const shouldAdvance = mode === "create" && currentTab === "content" && !scheduleReady

  function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (loading || saving || loadError) return

    const invalid = (tab: string, message: string) => {
      setCurrentTab(tab)
      setError(message)
    }
    if (!task.task_name.trim()) return invalid("content", t("toastMustName"))
    if (task.task_type === "command" && !task.command.trim()) return invalid("content", t("toastCmdRequired"))
    if (task.task_type === "script" && !selectedScript) return invalid("content", t("toastScriptRequired"))
    if (isSftpTask && !servers.some((server) => server.id === task.sftp_server_id)) return invalid("content", t("toastSelectServer"))
    if (task.task_type === "sftp_upload" && (!task.sftp_target_path.trim() || (!task.sftp_upload_file && !task.sftp_staged_job_id))) {
      return invalid("content", t("toastSftpUploadRequired"))
    }
    if (task.task_type === "sftp_download" && !task.sftp_source_path.trim()) return invalid("content", t("toastSftpDownloadRequired"))
    if (isSftpTask && !sftpRetentionValid) return invalid("content", t("invalidRetention"))

    if (shouldAdvance) {
      setCurrentTab("schedule")
      return
    }

    if (!serversReady) return invalid("schedule", t("toastSelectServer"))
    if (!task.cron_expression.trim()) return invalid("schedule", t("toastMustNameCron"))
    if (!cronValid) return invalid("schedule", t("fieldCronHelp"))
    onSubmit()
  }

  const footerStatus = loading ? (
    t("loading")
  ) : loadError ? (
    <span className="flex flex-wrap items-center gap-2">
      <span>{t("toastLoadFailed")}</span>
      <Button type="button" variant="outline" size="sm" className="h-6 px-2 text-xs" onClick={onRetry}>
        {t("retry")}
      </Button>
    </span>
  ) : error ? (
    error
  ) : (
    <span className="font-mono tabular-nums">
      {task.cron_expression.trim() || "—"}
      {!isSftpTask && task.server_ids.length > 0 ? ` · ${task.server_ids.length}` : ""}
    </span>
  )

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        showCloseButton={!saving}
        dismissOnEscape={!saving}
        onEscapeKeyDown={(event) => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-3xl`}
      >
        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <FormDialogHeader
            icon={<CalendarClock className="size-4" />}
            title={mode === "create" ? t("dialogCreateTitle") : t("dialogEditTitle")}
            description={mode === "create" ? t("dialogCreateDescription") : t("dialogEditDescription")}
          />

          <FormDialogTabs value={currentTab} onValueChange={(value) => { setError(""); setCurrentTab(value) }}>
            <FormDialogTabList ariaLabel={mode === "create" ? t("dialogCreateTitle") : t("dialogEditTitle")}>
              <FormDialogTabTrigger
                value="content"
                icon={<FileCode2 className="size-3.5" />}
                status={contentReady ? "complete" : "none"}
                disabled={saving}
              >
                {t("dialogTabContent")}
              </FormDialogTabTrigger>
              <FormDialogTabTrigger
                value="schedule"
                icon={<Clock className="size-3.5" />}
                status={scheduleReady ? "complete" : "none"}
                badge={!isSftpTask && task.server_ids.length > 0 ? task.server_ids.length : undefined}
                disabled={saving}
              >
                {t("dialogTabSchedule")}
              </FormDialogTabTrigger>
            </FormDialogTabList>

            {/* Tab 1: 任务内容 */}
            <FormDialogTabContent value="content" disabled={saving}>
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <Label htmlFor="task-name" className="text-xs font-medium">
                    {t("fieldTaskName")} <span className="text-destructive">*</span>
                  </Label>
                  <Input
                    id="task-name"
                    className="h-9 bg-background text-sm"
                    placeholder={t("fieldTaskNamePlaceholder")}
                    value={task.task_name}
                    onChange={(e) => onTaskChange({ ...task, task_name: e.target.value })}
                  />
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="task-type" className="text-xs font-medium">
                    {t("fieldTaskType")} <span className="text-destructive">*</span>
                  </Label>
                  {mode === "edit" ? (
                    <div className="flex h-9 items-center gap-2 rounded-md border border-divider bg-muted/35 px-3">
                      <Badge variant="outline" className="font-normal">{getTaskTypeLabel(task.task_type, t)}</Badge>
                    </div>
                  ) : (
                    <Select
                      value={task.task_type}
                      onValueChange={(value) =>
                        onTaskChange({
                          ...task,
                          task_type: value === "sftp_upload" || value === "sftp_download" || value === "script" ? value : "command",
                          server_ids: (value === "sftp_upload" || value === "sftp_download") ? [] : task.server_ids,
                          command: value === task.task_type ? task.command : "",
                          sftp_upload_file: value === "sftp_upload" ? task.sftp_upload_file : null,
                          script_id: value === "script" ? task.script_id : null,
                        })
                      }
                    >
                      <SelectTrigger id="task-type" className="h-9 w-full bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="command">{t("typeCommand")}</SelectItem>
                        <SelectItem value="script">{t("typeScript")}</SelectItem>
                        <SelectItem value="sftp_upload">{t("typeSftpUpload")}</SelectItem>
                        <SelectItem value="sftp_download">{t("typeSftpDownload")}</SelectItem>
                      </SelectContent>
                    </Select>
                  )}
                </div>
              </div>

              <div className="space-y-1.5">
                <Label htmlFor="task-description" className="text-xs font-medium">{t("fieldTaskDescription")}</Label>
                <Input
                  id="task-description"
                  className="h-9 bg-background text-sm"
                  placeholder={t("fieldTaskDescriptionPlaceholder")}
                  value={task.description}
                  onChange={(e) => onTaskChange({ ...task, description: e.target.value })}
                />
              </div>

              <div className="border-t border-divider pt-4">
                {task.task_type === "command" && (
                  <div className="space-y-1.5">
                    <Label htmlFor="task-command" className="text-xs font-medium">
                      {t("fieldCommandLabel")} <span className="text-destructive">*</span>
                    </Label>
                    <Textarea
                      id="task-command"
                      placeholder={t("fieldCommandPlaceholder")}
                      className="min-h-44 bg-background font-mono text-sm leading-6"
                      spellCheck={false}
                      autoCapitalize="off"
                      value={task.command}
                      onChange={(e) => onTaskChange({ ...task, command: e.target.value })}
                    />
                  </div>
                )}

                {task.task_type === "script" && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <Label className="text-xs font-medium">
                        {t("scriptSelectedLabel")} <span className="text-destructive">*</span>
                      </Label>
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        onClick={onOpenScriptLibrary}
                      >
                        {task.script_id ? t("scriptChangeButton") : t("scriptLibraryButton")}
                      </Button>
                    </div>

                    {selectedScript ? (
                      <div className="space-y-2 rounded-md bg-surface-hover p-3">
                        <div className="flex items-center gap-2 text-sm font-medium">
                          <FileText className="size-4 text-muted-foreground" />
                          <span className="min-w-0 break-all">{selectedScript.name}</span>
                        </div>
                        {selectedScript.description ? (
                          <p className="text-xs text-muted-foreground">{selectedScript.description}</p>
                        ) : null}
                        <pre className="max-h-48 overflow-auto whitespace-pre-wrap break-words rounded bg-muted p-2.5 font-mono text-xs">
                          {selectedScript.content}
                        </pre>
                      </div>
                    ) : task.script_id ? (
                      <div className="rounded-md bg-surface-hover p-3 text-xs text-muted-foreground">
                        ID: <code className="font-mono">{task.script_id}</code>
                      </div>
                    ) : (
                      <div className="flex flex-col items-center justify-center gap-2 rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
                        <FileText className="size-6 opacity-50" />
                        <p>{t("scriptChoosePlaceholder")}</p>
                      </div>
                    )}
                  </div>
                )}

                {task.task_type === "sftp_upload" && (
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <Upload className="size-4 text-muted-foreground" />
                      <span>{t("sftpUploadConfigTitle")}</span>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="sftp-server" className="text-xs font-medium">
                          {t("sftpTargetServer")} <span className="text-destructive">*</span>
                        </Label>
                        <Select
                          value={task.sftp_server_id}
                          onValueChange={(value) => onTaskChange({ ...task, sftp_server_id: value })}
                        >
                          <SelectTrigger id="sftp-server" className="h-9 w-full bg-background">
                            <SelectValue placeholder={t("sftpSelectServer")} />
                          </SelectTrigger>
                          <SelectContent>
                            {servers.map((server) => (
                              <SelectItem key={server.id} value={server.id}>
                                {server.name || server.host}
                                {server.status !== "online" ? ` (${t("serverStatusOffline")})` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="sftp-target-path" className="text-xs font-medium">
                          {t("sftpTargetPath")} <span className="text-destructive">*</span>
                        </Label>
                        <Input
                          id="sftp-target-path"
                          className="h-9 bg-background font-mono text-sm"
                          placeholder="/tmp"
                          value={task.sftp_target_path}
                          onChange={(e) => onTaskChange({ ...task, sftp_target_path: e.target.value })}
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center gap-1">
                          <Label htmlFor="sftp-upload-file" className="text-xs font-medium">
                            {mode === "edit" ? t("sftpReplaceFile") : t("sftpStagedFile")} {mode === "create" && <span className="text-destructive">*</span>}
                          </Label>
                          <FormDialogHint ariaLabel={t(mode === "edit" ? "sftpReplaceFile" : "sftpStagedFile")}>
                            {t(mode === "edit" ? "sftpReplaceFileHint" : "sftpStagedFileHint")}
                          </FormDialogHint>
                        </div>
                        <Input
                          id="sftp-upload-file"
                          type="file"
                          className="h-9 bg-background"
                          onChange={(e) => onTaskChange({
                            ...task,
                            sftp_upload_file: e.target.files?.[0] ?? null,
                          })}
                        />
                        {task.sftp_upload_file && <span className="block truncate text-sm">{task.sftp_upload_file.name}</span>}
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="sftp-retention" className="min-h-5 text-xs font-medium">{t("sftpRetentionDays")}</Label>
                        <Input
                          id="sftp-retention"
                          type="number"
                          min={1}
                          max={30}
                          className="h-9 bg-background tabular-nums"
                          value={task.sftp_retention_days}
                          onChange={(e) => onTaskChange({
                            ...task,
                            sftp_retention_days: Number.parseInt(e.target.value, 10) || 3,
                          })}
                        />
                      </div>
                    </div>
                  </div>
                )}

                {task.task_type === "sftp_download" && (
                  <div className="space-y-3.5">
                    <div className="flex items-center gap-2 text-xs font-medium text-foreground">
                      <Download className="size-4 text-muted-foreground" />
                      <span>{t("sftpDownloadConfigTitle")}</span>
                    </div>

                    <div className="grid gap-3 md:grid-cols-2">
                      <div className="space-y-1.5">
                        <Label htmlFor="sftp-server-download" className="text-xs font-medium">
                          {t("sftpSourceServer")} <span className="text-destructive">*</span>
                        </Label>
                        <Select
                          value={task.sftp_server_id}
                          onValueChange={(value) => onTaskChange({ ...task, sftp_server_id: value })}
                        >
                          <SelectTrigger id="sftp-server-download" className="h-9 w-full bg-background">
                            <SelectValue placeholder={t("sftpSelectServer")} />
                          </SelectTrigger>
                          <SelectContent>
                            {servers.map((server) => (
                              <SelectItem key={server.id} value={server.id}>
                                {server.name || server.host}
                                {server.status !== "online" ? ` (${t("serverStatusOffline")})` : ""}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="space-y-1.5">
                        <Label htmlFor="sftp-retention-download" className="text-xs font-medium">{t("sftpRetentionDays")}</Label>
                        <Input
                          id="sftp-retention-download"
                          type="number"
                          min={1}
                          max={30}
                          className="h-9 bg-background tabular-nums"
                          value={task.sftp_retention_days}
                          onChange={(e) => onTaskChange({
                            ...task,
                            sftp_retention_days: Number.parseInt(e.target.value, 10) || 3,
                          })}
                        />
                      </div>

                      <div className="space-y-1.5 md:col-span-2">
                        <div className="flex items-center gap-1">
                          <Label htmlFor="sftp-source-path" className="text-xs font-medium">
                            {t("sftpSourcePath")} <span className="text-destructive">*</span>
                          </Label>
                          <FormDialogHint ariaLabel={t("sftpDownloadHint")}>{t("sftpDownloadHint")}</FormDialogHint>
                        </div>
                        <Input
                          id="sftp-source-path"
                          className="h-9 bg-background font-mono text-sm"
                          placeholder="/var/log/app.log"
                          value={task.sftp_source_path}
                          onChange={(e) => onTaskChange({ ...task, sftp_source_path: e.target.value })}
                        />
                      </div>
                    </div>
                  </div>
                )}
              </div>
            </FormDialogTabContent>

            {/* Tab 2: 目标与调度 */}
            <FormDialogTabContent value="schedule" disabled={saving}>
              {!isSftpTask && (
                <ServerTagSelector
                  servers={servers}
                  selectedIds={task.server_ids}
                  onSelectedChange={(ids) => onTaskChange({ ...task, server_ids: ids })}
                  label={t("fieldTargetServers")}
                  required
                  t={t}
                />
              )}

              <div className={isSftpTask ? "space-y-3" : "space-y-3 border-t border-divider pt-4"}>
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Label htmlFor="cron-expression" className="text-xs font-medium">
                      {t("fieldCronExpression")} <span className="text-destructive">*</span>
                    </Label>
                    <FormDialogHint ariaLabel={t("fieldCronHelp")}>{t("fieldCronHelp")}</FormDialogHint>
                  </div>
                  <Input
                    id="cron-expression"
                    placeholder={t("fieldCronPlaceholder")}
                    value={task.cron_expression}
                    onChange={(e) => onTaskChange({ ...task, cron_expression: e.target.value })}
                    className="h-9 bg-background font-mono text-sm"
                  />
                  <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <span className="text-xs text-muted-foreground">{t("cronPresetsLabel")}:</span>
                    {CRON_PRESETS.map((preset) => (
                      <Button
                        key={preset.value}
                        type="button"
                        variant={task.cron_expression === preset.value ? "secondary" : "outline"}
                        size="sm"
                        className="h-7 px-2.5 text-xs"
                        onClick={() => onTaskChange({ ...task, cron_expression: preset.value })}
                      >
                        {t(preset.labelKey)}
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-3 pt-1 sm:grid-cols-2 sm:items-end">
                  <div className="space-y-1.5">
                    <Label htmlFor="timezone" className="text-xs font-medium">{t("fieldTimezone")}</Label>
                    <Select
                      value={task.timezone}
                      onValueChange={(value) => onTaskChange({ ...task, timezone: value })}
                    >
                      <SelectTrigger id="timezone" className="h-9 w-full bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {BASE_TIMEZONES.map((tz) => (
                          <SelectItem key={tz.value} value={tz.value}>
                            {"labelKey" in tz ? t(tz.labelKey) : tz.label}
                          </SelectItem>
                        ))}
                        {hasCustomTimezone ? (
                          <SelectItem value={task.timezone}>{task.timezone}</SelectItem>
                        ) : null}
                      </SelectContent>
                    </Select>
                  </div>

                  <label className="flex h-9 cursor-pointer items-center justify-between gap-3 rounded-md border border-divider bg-muted/25 px-3 text-xs font-medium">
                    <span>{mode === "create" ? t("fieldEnableOnCreate") : t("fieldEnableTask")}</span>
                    <Switch
                      id="task-enabled"
                      checked={task.enabled}
                      onCheckedChange={(checked) => onTaskChange({ ...task, enabled: checked })}
                    />
                  </label>
                </div>
              </div>
            </FormDialogTabContent>
          </FormDialogTabs>

          <FormDialogFooter
            status={footerStatus}
            statusTone={error || loadError ? "negative" : "muted"}
            statusRole={error || loadError ? "alert" : "status"}
          >
            <Button type="button" variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>
              {t("dialogCancel")}
            </Button>
            <Button type="submit" size="sm" disabled={loading || saving || loadError}>
              {saving ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {saving
                ? t("saving")
                : mode === "edit"
                  ? t("dialogEditSubmit")
                  : shouldAdvance
                    ? t("next")
                    : t("dialogCreateSubmit")}
            </Button>
          </FormDialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

function getTaskTypeLabel(type: ScheduledTaskType, t: (key: string) => string) {
  if (type === "command") return t("typeCommand")
  if (type === "script") return t("typeScript")
  if (type === "sftp_upload") return t("typeSftpUpload")
  if (type === "sftp_download") return t("typeSftpDownload")
  return type
}
