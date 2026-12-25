import { useEffect, useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { KeyRound, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import { FORM_DIALOG_CONTENT_CLASS, FormDialogBody, FormDialogFooter, FormDialogHeader, FormDialogHint } from "@/components/ui/form-dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { PrivateKeyInput } from "./private-key-input"
import type { SSHKey, SSHKeyApi } from "@/lib/api/ssh-keys"
import { getErrorMessage } from "@/lib/error-utils"

// 选择框不接受空值，以该值表示“不使用已保存密钥”。
const TEMPORARY_KEY = "temporary"

export function SSHKeySelector({ api, value, onChange, onPendingChange, onBusyChange }: {
  api: SSHKeyApi
  /** 已保存密钥的 ID；空字符串表示不使用已保存密钥。 */
  value: string
  onChange: (id: string) => void
  onPendingChange: (pending: boolean) => void
  onBusyChange: (busy: boolean) => void
}) {
  const { t } = useTranslation("servers")
  const id = useId()
  const [keys, setKeys] = useState<SSHKey[]>([])
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [importDialogOpen, setImportDialogOpen] = useState(false)
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [name, setName] = useState("")
  const [material, setMaterial] = useState("")
  const [passphrase, setPassphrase] = useState("")
  const [reload, setReload] = useState(0)
  const selected = keys.find(key => key.id === value)

  useEffect(() => {
    onBusyChange(busy)
    return () => onBusyChange(false)
  }, [busy, onBusyChange])

  useEffect(() => {
    onPendingChange(importDialogOpen || busy)
    return () => onPendingChange(false)
  }, [importDialogOpen, busy, onPendingChange])


  useEffect(() => {
    let active = true
    setLoading(true)
    setError("")
    api.list().then(items => { if (active) setKeys(items ?? []) })
      .catch(err => { if (active) setError(getErrorMessage(err, t("keyLoadFailed"))) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [api, reload, t])

  const clearImport = () => {
    setImportDialogOpen(false)
    setName("")
    setMaterial("")
    setPassphrase("")
  }

  const importKey = async () => {
    if (!name.trim() || !material.trim()) { setError(t("keyImportRequired")); return }
    setBusy(true)
    setError("")
    try {
      const key = await api.import({ name: name.trim(), private_key: material, passphrase })
      setKeys(items => [...items.filter(item => item.id !== key.id), key])
      onChange(key.id)
      clearImport()
    } catch (err) { setError(getErrorMessage(err, t("keyImportFailed"))) }
    finally { setBusy(false) }
  }

  const openImport = () => {
    setError("")
    setImportDialogOpen(true)
  }

  const deleteKey = async () => {
    if (!selected) return
    setBusy(true)
    setError("")
    try {
      await api.delete(selected.id)
      setKeys(items => items.filter(item => item.id !== selected.id))
      onChange("")
      setConfirmDelete(false)
    } catch (err) { setError(getErrorMessage(err, t("keyDeleteFailed"))); setConfirmDelete(false) }
    finally { setBusy(false) }
  }

  return <div className="space-y-3">
    <div className="space-y-1.5">
      <div className="flex h-7 items-center gap-1">
        <Label htmlFor={`${id}-select`} className="text-xs font-medium">{t("keySelectionLabel")}</Label>
        <FormDialogHint ariaLabel={t("keyReferenceHint")}>{t("keyReferenceHint")}</FormDialogHint>
      </div>
      <Select value={value || TEMPORARY_KEY} onValueChange={next => onChange(next === TEMPORARY_KEY ? "" : next)} disabled={loading || busy}>
        <SelectTrigger id={`${id}-select`} className="h-9 bg-background"><SelectValue /></SelectTrigger>
        <SelectContent>
          <SelectItem value={TEMPORARY_KEY}>{t("keyTemporary")}</SelectItem>
          {value && !selected && <SelectItem value={value}>{t("keyUnavailable", { id: value })}</SelectItem>}
          {keys.map(key => <SelectItem key={key.id} value={key.id}>{key.name} · {key.algorithm.toUpperCase()}</SelectItem>)}
        </SelectContent>
      </Select>
    </div>
    {selected?.passphrase_required && (
      <FormDialogHint ariaLabel={t("keyPassphraseOnConnect")}>
        {t("keyPassphraseOnConnect")}
      </FormDialogHint>
    )}
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="outline" size="sm" disabled={busy} onClick={openImport}>{t("keyImportAction")}</Button>
      {selected && <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => setConfirmDelete(true)}>{t("keyDeleteAction")}</Button>}
    </div>
    {error && !importDialogOpen && <div role="alert" className="text-sm text-destructive">{error}<Button type="button" variant="link" disabled={busy || loading} onClick={() => setReload(n => n + 1)}>{t("retryLoad")}</Button></div>}
    <ConfirmDialog open={confirmDelete} onOpenChange={setConfirmDelete} title={t("keyDeleteAction")} description={t("keyDeleteConfirm", { name: selected?.name ?? "" })} confirmText={t("keyDeleteAction")} variant="destructive" onConfirm={() => void deleteKey()} />
    <Dialog open={importDialogOpen} onOpenChange={open => { if (!busy) { setImportDialogOpen(open); if (!open) { setName(""); setMaterial(""); setPassphrase(""); setError("") } } }}>
      <DialogContent showCloseButton={!busy} dismissOnEscape={!busy} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-xl`}>
        <FormDialogHeader icon={<KeyRound className="size-4" />} title={t("keyImportAction")} description={t("keyReferenceHint")} srOnlyDescription />
        <FormDialogBody disabled={busy}>
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-name`} className="text-xs font-medium">{t("keyNameLabel")}</Label>
            <Input id={`${id}-name`} className="h-9 bg-background text-sm" value={name} onChange={e => setName(e.target.value)} autoComplete="off" data-bwignore="true" />
          </div>
          <PrivateKeyInput id={`${id}-material`} label={t("formPrivateKeyLabel")} value={material} disabled={busy} onChange={setMaterial} />
          <div className="space-y-1.5">
            <div className="flex items-center gap-1">
              <Label htmlFor={`${id}-passphrase`} className="text-xs font-medium">{t("keyPassphraseLabel")}</Label>
              <FormDialogHint ariaLabel={t("keyPassphraseHint")}>{t("keyPassphraseHint")}</FormDialogHint>
            </div>
            <Input id={`${id}-passphrase`} className="h-9 bg-background text-sm" type="password" value={passphrase} disabled={busy} onChange={e => setPassphrase(e.target.value)} autoComplete="off" data-bwignore="true" />
          </div>
        </FormDialogBody>
        <FormDialogFooter status={error || undefined} statusTone="negative" statusRole="alert">
          <Button type="button" variant="outline" size="sm" disabled={busy} onClick={clearImport}>{t("quickFormCancelButton")}</Button>
          <Button type="button" size="sm" disabled={busy} onClick={() => void importKey()}>
            {busy ? <Loader2 className="mr-1.5 size-3.5 animate-spin" /> : null}
            {t("keyImportSave")}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  </div>
}
