import { useId, useState } from "react"
import { Shield } from "lucide-react"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@/components/ui/form-dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import {
  useWorkspaceCommonTranslator,
  useWorkspaceSftpTranslator,
} from "@/components/ssh-workspace/use-workspace-translator"

interface ChmodDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  fileName: string
  currentPermissions: string
  onConfirm: (mode: string) => void | Promise<void>
}

const groups = ["chmodDialogOwner", "chmodDialogGroup", "chmodDialogOthers"] as const
const rights = ["chmodDialogRead", "chmodDialogWrite", "chmodDialogExecute"] as const

// Never guess permissions or silently clear special bits in an unsupported representation.
function parseMode(raw: string) {
  if (/^0?[0-7]{3}$/.test(raw)) return raw.slice(-3)
  if (!/^.[r-][w-][x-][r-][w-][x-][r-][w-][x-]$/.test(raw)) return ""
  return Number.parseInt(raw.slice(1).replaceAll("-", "0").replace(/[rwx]/g, "1"), 2).toString(8).padStart(3, "0")
}

export function ChmodDialog(props: ChmodDialogProps) {
  return props.open ? <PermissionForm key={props.fileName} {...props} /> : null
}

function PermissionForm({ onOpenChange, fileName, currentPermissions, onConfirm }: ChmodDialogProps) {
  const t = useWorkspaceSftpTranslator()
  const common = useWorkspaceCommonTranslator()
  const id = useId()
  const initial = parseMode(currentPermissions)
  const [input, setInput] = useState(initial)
  const [saving, setSaving] = useState(false)
  const [failed, setFailed] = useState(false)
  const valid = /^[0-7]{3}$/.test(input)
  const mode = valid ? Number.parseInt(input, 8) : 0
  const preview = Array.from("rwxrwxrwx", (symbol, index) => mode & (1 << (8 - index)) ? symbol : "-").join("")

  async function confirm() {
    if (!valid || !initial || saving || input === initial) return
    setSaving(true)
    setFailed(false)
    try {
      await onConfirm(`0${input}`)
      onOpenChange(false)
    } catch {
      setSaving(false)
      setFailed(true)
    }
  }

  const statusText = failed ? t("toastChmodFailedGeneric") : !valid && initial ? t("chmodInvalid") : undefined

  return (
    <Dialog open onOpenChange={open => { if (!saving) onOpenChange(open) }}>
      <DialogContent showCloseButton={!saving} className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-md`}>
        <FormDialogHeader
          icon={<Shield className="size-4" />}
          title={t("chmodDialogTitle")}
          showDescription
          description={<span className="font-mono [overflow-wrap:anywhere]">{fileName} · {currentPermissions}</span>}
        />
        <FormDialogBody>
          {initial ? <>
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-muted/35 px-3.5 py-2.5">
              <Label htmlFor={id} className="text-xs font-medium">{t("chmodDialogOctalLabel")}</Label>
              <Input id={id} value={input} inputMode="numeric" maxLength={3} autoComplete="off" spellCheck={false}
                className="h-8 w-20 bg-background text-center font-mono text-sm" aria-invalid={!valid} disabled={saving}
                onChange={event => { setInput(event.target.value); setFailed(false) }} />
              <output htmlFor={id} className="font-mono text-xs text-muted-foreground" aria-label={t("chmodDialogPreview")}>{valid ? preview : "—"}</output>
            </div>
            <table className="w-full table-fixed text-sm">
              <thead><tr className="text-xs text-muted-foreground">
                <td />
                {rights.map(right => <th className="break-words py-2 text-center font-medium" scope="col" key={right}>{t(right)}</th>)}
              </tr></thead>
              <tbody>{groups.map((group, row) => (
                <tr className="border-t border-divider" key={group}>
                  <th scope="row" className="break-words py-2.5 text-left text-xs font-medium">{t(group)}</th>
                  {rights.map((right, column) => {
                    const mask = 1 << (8 - row * 3 - column)
                    return <td key={right} className="text-center">
                      <Checkbox disabled={!valid || saving} checked={!!(mode & mask)} aria-label={`${t(group)} · ${t(right)}`}
                        onCheckedChange={() => { setInput((mode ^ mask).toString(8).padStart(3, "0")); setFailed(false) }} />
                    </td>
                  })}
                </tr>
              ))}</tbody>
            </table>
          </> : <p role="alert" className="text-sm text-caution">{t("chmodUnsupported")}</p>}
        </FormDialogBody>
        <FormDialogFooter status={statusText} statusTone="negative" statusRole="alert">
          <Button variant="outline" size="sm" disabled={saving} onClick={() => onOpenChange(false)}>{common("cancel")}</Button>
          <Button size="sm" disabled={!valid || !initial || input === initial || saving} onClick={() => void confirm()}>{common("confirm")}</Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
