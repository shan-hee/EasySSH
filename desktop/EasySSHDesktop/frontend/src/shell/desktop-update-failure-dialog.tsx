import { useCallback, useEffect, useMemo, useState } from "react"
import { Clipboard as WailsClipboard } from "@wailsio/runtime"
import { Button } from "@easyssh/app/components/ui/button"
import { Dialog, DialogContent } from "@easyssh/app/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@easyssh/app/components/ui/form-dialog"
import { Clipboard, FileText, FolderOpen, TriangleAlert, toast } from "@easyssh/app/desktop"
import { useTranslation } from "react-i18next"
import {
  clearDesktopUpdateFailureNotice,
  getDesktopUpdateFailureNotice,
  openDesktopPathInFileManager,
  type DesktopUpdateFailureNotice,
} from "../adapters/desktop-runtime"

let lastShownUpdateFailureKey = ""

export function DesktopUpdateFailureDialog() {
  const { t } = useTranslation("desktop")
  const [notice, setNotice] = useState<DesktopUpdateFailureNotice | null>(null)
  const [open, setOpen] = useState(false)

  useEffect(() => {
    let mounted = true
    let loading = false

    const loadNotice = async () => {
      if (loading) return
      loading = true
      try {
        const next = await getDesktopUpdateFailureNotice()
        if (!mounted || !next) return
        const key = updateFailureNoticeKey(next)
        if (key && key === lastShownUpdateFailureKey) return
        lastShownUpdateFailureKey = key
        setNotice(next)
        setOpen(true)
        void clearDesktopUpdateFailureNotice()
        toast.error(t("updateFailureToastTitle"), {
          description: next.relaunched_original
            ? t("updateFailureRelaunchedDescription")
            : t("updateFailureNotRelaunchedDescription"),
        })
      } catch (error) {
        console.error("Failed to load update failure notice:", error)
      } finally {
        loading = false
      }
    }

    void loadNotice()
    const timer = window.setInterval(() => {
      void loadNotice()
    }, 3000)

    return () => {
      mounted = false
      window.clearInterval(timer)
    }
  }, [t])

  const manualCommand = useMemo(() => notice ? createManualReplaceCommand(notice) : "", [notice])

  const handleCopyCommand = useCallback(() => {
    if (!manualCommand) return
    void WailsClipboard.SetText(manualCommand)
      .then(() => toast.success(t("updateFailureCopySuccess")))
      .catch(() => toast.error(t("updateFailureCopyFailed")))
  }, [manualCommand, t])

  const handleOpenPath = useCallback((path?: string) => {
    if (!path) return
    void openDesktopPathInFileManager(path)
      .catch((error) => {
        console.error("Failed to open update path:", error)
        toast.error(t("updateFailureOpenPathFailed"))
      })
  }, [t])

  if (!notice) {
    return null
  }

  const rows = [
    [t("updateFailureStageLabel"), notice.stage],
    [t("updateFailureReasonLabel"), notice.message],
    [t("updateFailureTargetLabel"), notice.target],
    [t("updateFailureSourceLabel"), notice.new_path || t("desktopUnknownLabel")],
    [t("updateFailureBackupLabel"), notice.backup || t("desktopUnknownLabel")],
    [t("updateFailureLogLabel"), notice.log_path || t("desktopUnknownLabel")],
  ] as const

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent dismissOnEscape className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(36rem,calc(100dvh-2rem))] sm:max-w-3xl [--wails-draggable:no-drag]`}>
        <FormDialogHeader
          icon={<TriangleAlert className="size-4 text-destructive" />}
          title={t("updateFailureDialogTitle")}
          showDescription
          description={notice.relaunched_original
            ? t("updateFailureRelaunchedDescription")
            : t("updateFailureNotRelaunchedDescription")}
        />

        <FormDialogBody>
          <div className="grid min-w-0 gap-2 text-[13px]">
          {rows.map(([label, value]) => (
            <div key={label} className="grid min-w-0 grid-cols-[92px_minmax(0,1fr)] items-start gap-3">
              <span className="text-muted-foreground">{label}</span>
              <span className="min-w-0 select-text break-all" title={value}>{value}</span>
            </div>
          ))}
          </div>

          <div className="grid min-w-0 gap-2 border-t pt-3">
          <div className="text-sm font-medium">{t("updateFailureManualTitle")}</div>
          <p className="text-sm text-muted-foreground">{t("updateFailureManualDescription")}</p>
          <pre tabIndex={0} className="max-h-44 select-text overflow-auto whitespace-pre-wrap break-all rounded-md bg-muted/60 p-3 font-mono text-xs leading-5">{manualCommand || t("updateFailureManualUnavailable")}</pre>
          </div>
        </FormDialogBody>

        <FormDialogFooter className="flex-wrap">
          {notice.log_path ? (
            <Button type="button" variant="outline" onClick={() => handleOpenPath(notice.log_path)}>
              <FileText className="h-4 w-4" />
              {t("updateFailureOpenLogLabel")}
            </Button>
          ) : null}
          <Button type="button" variant="outline" onClick={() => handleOpenPath(notice.target)}>
            <FolderOpen className="h-4 w-4" />
            {t("updateFailureOpenFolderLabel")}
          </Button>
          <Button type="button" disabled={!manualCommand} onClick={handleCopyCommand}>
            <Clipboard className="h-4 w-4" />
            {t("updateFailureCopyCommandLabel")}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function updateFailureNoticeKey(notice: DesktopUpdateFailureNotice): string {
  return [notice.failed_at, notice.stage, notice.message, notice.target].join("|")
}

function createManualReplaceCommand(notice: DesktopUpdateFailureNotice): string {
  const source = notice.manual_replace_source || notice.new_path
  const target = notice.manual_replace_target || notice.target
  if (!source || !target) {
    return ""
  }

  const workingDir = parentPath(target)
  return [
    `$source = '${escapePowerShellSingleQuoted(source)}'`,
    `$target = '${escapePowerShellSingleQuoted(target)}'`,
    "Stop-Process -Name EasySSH -ErrorAction SilentlyContinue",
    "Copy-Item -LiteralPath $source -Destination $target -Force",
    workingDir
      ? `Start-Process -FilePath $target -WorkingDirectory '${escapePowerShellSingleQuoted(workingDir)}'`
      : "Start-Process -FilePath $target",
  ].join("\n")
}

function escapePowerShellSingleQuoted(value: string): string {
  return value.replace(/'/g, "''")
}

function parentPath(path: string): string {
  const normalized = path.replace(/[\\/]+$/, "")
  const index = Math.max(normalized.lastIndexOf("\\"), normalized.lastIndexOf("/"))
  return index > 0 ? normalized.slice(0, index) : ""
}
