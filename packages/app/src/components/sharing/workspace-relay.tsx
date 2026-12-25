import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { ArrowRightLeft } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogHint,
} from "@/components/ui/form-dialog"
import type { AccessResource } from "@/lib/api/grants"
import { transferJobsApi } from "@/lib/api/transfer-jobs"
import { openWorkspaceTask } from "@/lib/workspace-task-navigation"

export function WorkspaceRelay({
  resources,
}: {
  resources: AccessResource[]
  desktop?: boolean
}) {
  const { t } = useTranslation("sharing")
  const formId = useId()
  const [open, setOpen] = useState(false),
    [busy, setBusy] = useState(false)
  const [source, setSource] = useState(""),
    [target, setTarget] = useState("")
  const [sourcePath, setSourcePath] = useState(""),
    [targetPath, setTargetPath] = useState("")
  const [error, setError] = useState(""),
    [task, setTask] = useState("")
  const sources = resources.filter(
    (r) => !r.paused && r.actions.includes("files.download"),
  )
  const targets = resources.filter(
    (r) => !r.paused && r.actions.includes("files.upload"),
  )
  const valid = source !== target && sources.some(r => r.id === source) && targets.some(r => r.id === target)
  if (!sources.some((s) => targets.some((d) => d.id !== s.id))) return null
  return (
    <>
      <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
        {t("relay")}
      </Button>
      <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value) }}>
        <DialogContent showCloseButton={!busy} className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-lg`}>
          <FormDialogHeader
            icon={<ArrowRightLeft className="size-4" />}
            title={t("relay")}
            description={t("relayHint")}
          />

          <form
            id={formId}
            className="flex min-h-0 flex-1 flex-col"
            onSubmit={(e) => {
              e.preventDefault()
              if (busy || !valid) return
              setBusy(true)
              setError("")
              void transferJobsApi
                .createRelay({
                  sourceServerId: source,
                  targetServerId: target,
                  sourcePath,
                  targetPath,
                })
                .then((job) => setTask(job.task_run_id || ""))
                .catch((e) => setError(String(e)))
                .finally(() => setBusy(false))
            }}
          >
            <FormDialogBody disabled={busy}>
              <div className="space-y-3">
                <div className="space-y-1.5">
                  <Label htmlFor={`${formId}-source`} className="text-xs font-medium">{t("sourceServer")}</Label>
                  <Select
                    value={source}
                    onValueChange={(value) => {
                      setSource(value)
                      if (value === target) setTarget("")
                      setTask("")
                      setError("")
                    }}
                  >
                    <SelectTrigger id={`${formId}-source`} className="h-9 w-full bg-background">
                      <SelectValue placeholder={t("selectValue")} />
                    </SelectTrigger>
                    <SelectContent>
                      {sources.map((r) => (
                        <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Input
                  required
                  aria-label={t("sourcePath")}
                  placeholder={t("sourcePath")}
                  className="h-9 bg-background font-mono text-sm"
                  autoComplete="off"
                  pattern="/.*"
                  value={sourcePath}
                  onChange={(e) => { setSourcePath(e.target.value); setTask(""); setError("") }}
                />
              </div>

              <div className="space-y-3 border-t border-divider pt-4">
                <div className="space-y-1.5">
                  <div className="flex items-center gap-1">
                    <Label htmlFor={`${formId}-target`} className="text-xs font-medium">{t("targetServer")}</Label>
                    <FormDialogHint ariaLabel={t("relayHint")}>{t("relayHint")}</FormDialogHint>
                  </div>
                  <Select
                    value={target}
                    onValueChange={(value) => {
                      setTarget(value)
                      setTask("")
                      setError("")
                    }}
                  >
                    <SelectTrigger id={`${formId}-target`} className="h-9 w-full bg-background">
                      <SelectValue placeholder={t("selectValue")} />
                    </SelectTrigger>
                    <SelectContent>
                      {targets
                        .filter((r) => r.id !== source)
                        .map((r) => (
                          <SelectItem key={r.id} value={r.id}>{r.name}</SelectItem>
                        ))}
                    </SelectContent>
                  </Select>
                </div>
                <Input
                  required
                  aria-label={t("targetPath")}
                  placeholder={t("targetPath")}
                  className="h-9 bg-background font-mono text-sm"
                  autoComplete="off"
                  pattern="/.*"
                  value={targetPath}
                  onChange={(e) => { setTargetPath(e.target.value); setTask(""); setError("") }}
                />
              </div>
            </FormDialogBody>

            <FormDialogFooter status={error || undefined} statusTone="negative" statusRole="alert">
              {task && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    setOpen(false)
                    openWorkspaceTask(task)
                  }}
                >
                  {t("viewTask")}
                </Button>
              )}
              <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setOpen(false)}>
                {t("cancel")}
              </Button>
              <Button size="sm" disabled={busy || !valid || !sourcePath || !targetPath} type="submit">
                {t("startRelay")}
              </Button>
            </FormDialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  )
}
