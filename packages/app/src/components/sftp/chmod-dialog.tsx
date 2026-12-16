
import { useId, useState } from "react"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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

  return (
    <Dialog open onOpenChange={open => { if (!saving) onOpenChange(open) }}>
      <DialogContent showCloseButton={!saving} className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{t("chmodDialogTitle")}</DialogTitle>
          <DialogDescription className="font-mono [overflow-wrap:anywhere]">{fileName} · {currentPermissions}</DialogDescription>
        </DialogHeader>
        {initial ? <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Label htmlFor={id}>{t("chmodDialogOctalLabel")}</Label>
            <Input id={id} value={input} inputMode="numeric" maxLength={3} autoComplete="off" spellCheck={false}
              className="w-20 text-center font-mono" aria-invalid={!valid} disabled={saving}
              onChange={event => { setInput(event.target.value); setFailed(false) }} />
            <output htmlFor={id} className="font-mono text-sm" aria-label={t("chmodDialogPreview")}>{valid ? preview : "—"}</output>
          </div>
          {!valid && <p role="alert" className="text-sm text-negative">{t("chmodInvalid")}</p>}
          <table className="w-full table-fixed text-sm">
            <thead><tr className="text-muted-foreground">
              <td />
              {rights.map(right => <th className="break-words py-2 text-center font-medium" scope="col" key={right}>{t(right)}</th>)}
            </tr></thead>
            <tbody>{groups.map((group, row) => (
              <tr className="border-t" key={group}>
                <th scope="row" className="break-words py-3 text-left font-medium">{t(group)}</th>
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
        {failed && <p role="alert" className="text-sm text-negative">{t("toastChmodFailedGeneric")}</p>}
        <DialogFooter>
          <Button variant="outline" disabled={saving} onClick={() => onOpenChange(false)}>{common("cancel")}</Button>
          <Button disabled={!valid || !initial || input === initial || saving} onClick={() => void confirm()}>{common("confirm")}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
