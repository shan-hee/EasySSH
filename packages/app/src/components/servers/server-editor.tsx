import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Checkbox } from "@/components/ui/checkbox"
import { Switch } from "@/components/ui/switch"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Disclosure } from "@/components/ui/disclosure"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { authMethodLabelKey, normalizeSSHAuthMethod, requiresPassword, requiresPrivateKey, SSH_AUTH_METHODS } from "@/lib/ssh-auth-methods"
import { getErrorMessage } from "@/lib/error-utils"
import type { Server } from "@/lib/server-types"
import type { SSHKeyApi } from "@/lib/api/ssh-keys"
import { JumpServerSelector, type JumpServerApi } from "./jump-server-selector"
import { ServerTagCombobox } from "./server-tag-combobox"
import { SSHKeySelector } from "./ssh-key-selector"
import { setOpsMaintenance } from "@/lib/ai-mcp-preview"

export type ServerEditorTarget =
  | { kind: "create" }
  | { kind: "edit" | "duplicate"; server: Server }

function initialDraft(target: ServerEditorTarget, duplicateName: string) {
  const server = target.kind === "create" ? undefined : target.server
  return {
    name: target.kind === "duplicate" ? duplicateName : server?.name ?? "",
    host: server?.host ?? "",
    port: String(server?.port ?? 22),
    username: server?.username ?? "",
    authMethod: normalizeSSHAuthMethod(server?.auth_method),
    password: "",
    sshKeyId: server?.ssh_key_id ?? "",
    rememberPassword: target.kind === "edit" && !!server?.has_password,
    tags: server?.tags ?? [],
    description: server?.description ?? "",
    group: server?.group ?? "",
    jumpServer: server?.jump_server_id ?? "",
    automaticMaintenance: true,
  }
}

export type ServerDraft = ReturnType<typeof initialDraft>

export function ServerEditor({ target, api, groups, tags, onSave, onClose, restoreFocus }: {
  target: ServerEditorTarget
  api: JumpServerApi & { sshKeys: SSHKeyApi }
  groups: string[]
  tags: string[]
  onSave: (draft: ServerDraft) => Promise<void>
  onClose: () => void
  restoreFocus?: () => void
}) {
  const { t } = useTranslation("servers")
  const id = useId()
  const editing = target.kind === "edit"
  const hasStoredPassword = editing && !!target.server.has_password
  const [initial] = useState(() => initialDraft(target, target.kind === "duplicate"
    ? t("duplicateName", { name: target.server.name || target.server.host }) : ""))
  const [draft, setDraft] = useState(initial)
  const [newTag, setNewTag] = useState("")
  const [advanced, setAdvanced] = useState(Boolean(initial.jumpServer || initial.description))
  const [keyPending, setKeyPending] = useState(false)
  const [keyBusy, setKeyBusy] = useState(false)
  const [saving, setSaving] = useState(false)
  const [discard, setDiscard] = useState(false)
  const [error, setError] = useState("")
  const [invalid, setInvalid] = useState("")
  const busy = saving || keyBusy
  const hasPassword = requiresPassword(draft.authMethod)
  const hasKey = requiresPrivateKey(draft.authMethod)
  const dirty = draft !== initial || !!newTag.trim() || keyPending
  const patch = (values: Partial<ServerDraft>) => {
    setDraft(current => ({ ...current, ...values }))
    setInvalid("")
    setError("")
  }
  const requestClose = () => {
    if (busy) return
    if (dirty) setDiscard(true)
    else onClose()
  }

  function withTag(raw: string) {
    const tag = raw.trim()
    return !tag || draft.tags.some(item => item.toLocaleLowerCase() === tag.toLocaleLowerCase())
      ? draft.tags : [...draft.tags, tag]
  }

  async function save() {
    if (busy || keyPending) return
    const reject = (field: string, message: string) => {
      setInvalid(field)
      setError(message)
      document.getElementById(`${id}-${field}`)?.focus()
    }
    if (!draft.host.trim()) return reject("host", t("quickFormHostRequired"))
    if (!/^\d{1,5}$/.test(draft.port) || Number(draft.port) < 1 || Number(draft.port) > 65535) {
      return reject("port", t("quickFormPortInvalid"))
    }
    if (!draft.username.trim()) return reject("username", t("quickFormUsernameRequired"))
    if (hasPassword && draft.rememberPassword && !hasStoredPassword && !draft.password) {
      return reject("password", t("passwordRequiredToStore"))
    }
    setSaving(true)
    setError("")
    try {
      await onSave({
        ...draft, host: draft.host.trim(), username: draft.username.trim(),
        group: draft.group.trim(), name: draft.name.trim(), tags: withTag(newTag),
      })
      if (editing) {
        setOpsMaintenance(`server:${target.server.id}`, draft.automaticMaintenance)
      }
      onClose()
    } catch (cause) {
      setError(getErrorMessage(cause, t(editing ? "toastUpdateFailed" : "toastCreateFailed")))
      setSaving(false)
    }
  }

  return <>
    <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
      <DialogContent showCloseButton={!busy} dismissOnEscape={!busy} className="flex max-h-[calc(100dvh-2rem)] flex-col gap-0 overflow-hidden p-0 sm:max-w-2xl"
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}
        onCloseAutoFocus={restoreFocus ? event => { event.preventDefault(); restoreFocus() } : undefined}>
        <DialogHeader className="shrink-0 border-b border-divider px-5 py-4 pr-12">
          <DialogTitle>{t(editing ? "editDialogTitle" : target.kind === "duplicate" ? "duplicateDialogTitle" : "quickFormDialogTitle")}</DialogTitle>
          <DialogDescription className={target.kind === "duplicate" ? "text-sm" : "sr-only"}>
            {t(editing ? "editDialogDescription" : target.kind === "duplicate" ? "duplicateDialogDescription" : "quickFormDialogDescription")}
          </DialogDescription>
        </DialogHeader>
        <form className="flex min-h-0 flex-col" onSubmit={event => { event.preventDefault(); void save() }}>
          <div className="min-h-0 overflow-y-auto overscroll-contain px-5">
            <fieldset disabled={saving} className="min-w-0 divide-y">
              <div className="space-y-4 py-5">
                <div className="grid grid-cols-[minmax(0,1fr)_5.25rem] gap-3 sm:grid-cols-[minmax(0,1fr)_7rem]">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={`${id}-host`}>{t("quickFormHostLabel")} <span aria-hidden="true" className="text-negative">*</span></Label>
                    <Input id={`${id}-host`} spellCheck={false} autoCapitalize="none" autoComplete="off" className="font-mono"
                      placeholder={t("quickFormHostPlaceholder")} value={draft.host} aria-invalid={invalid === "host"}
                      onChange={event => patch({ host: event.target.value })} />
                  </div>
                  <div className="space-y-2">
                    <Label htmlFor={`${id}-port`}>{t("quickFormPortLabel")} <span aria-hidden="true" className="text-negative">*</span></Label>
                    <Input id={`${id}-port`} inputMode="numeric" className="tabular-nums" value={draft.port}
                      aria-invalid={invalid === "port"} onChange={event => patch({ port: event.target.value })} />
                  </div>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={`${id}-username`}>{t("quickFormUsernameLabel")} <span aria-hidden="true" className="text-negative">*</span></Label>
                    <Input id={`${id}-username`} autoComplete="username" autoCapitalize="none" spellCheck={false}
                      placeholder="root"
                      value={draft.username} aria-invalid={invalid === "username"}
                      onChange={event => patch({ username: event.target.value })} />
                  </div>
                  <div className="min-w-0 space-y-2">
                    <Label htmlFor={`${id}-auth`}>{t("quickFormAuthMethodLabel")}</Label>
                    <Select disabled={keyPending || saving} value={draft.authMethod}
                      onValueChange={value => patch({ authMethod: normalizeSSHAuthMethod(value) })}>
                      <SelectTrigger id={`${id}-auth`} className="w-full"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        {SSH_AUTH_METHODS.map(method =>
                          <SelectItem key={method} value={method}>{t(authMethodLabelKey(method))}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>
                {hasPassword && <>
                  <div className="flex items-start gap-2">
                    <Checkbox id={`${id}-remember`} checked={draft.rememberPassword}
                      onCheckedChange={checked => patch({ rememberPassword: checked === true, password: "" })} />
                    <div className="space-y-1">
                      <Label htmlFor={`${id}-remember`}>{t("quickFormRememberPasswordLabel")}</Label>
                      <p className="text-xs leading-relaxed text-muted-foreground">{t("quickFormRememberCredentialDescription")}</p>
                    </div>
                  </div>
                  {draft.rememberPassword && <div className="space-y-2">
                    <Label htmlFor={`${id}-password`}>{t("quickFormPasswordLabel")}</Label>
                    <Input id={`${id}-password`} type="password" autoComplete="current-password" value={draft.password}
                      aria-invalid={invalid === "password"} onChange={event => patch({ password: event.target.value })}
                      placeholder={t(hasStoredPassword ? "keepPassword" : "quickFormPasswordPlaceholder")} />
                  </div>}
                </>}
                {hasStoredPassword && (!hasPassword || !draft.rememberPassword) &&
                  <p role="status" className="text-sm text-caution">{t("removeStoredPassword")}</p>}
                {hasKey && <SSHKeySelector api={api.sshKeys} value={draft.sshKeyId}
                  onChange={sshKeyId => patch({ sshKeyId })} onPendingChange={setKeyPending} onBusyChange={setKeyBusy} />}
              </div>
              <div className="grid gap-4 py-5 sm:grid-cols-2">
                <div className="space-y-2 sm:col-span-2">
                  <Label htmlFor={`${id}-name`}>{t("quickFormNameLabel")}</Label>
                  <Input id={`${id}-name`} placeholder={t("quickFormNamePlaceholder", { defaultValue: "例如：新加坡生产节点" })} value={draft.name} onChange={event => patch({ name: event.target.value })} />
                </div>
                <div className="min-w-0 space-y-2">
                  <Label htmlFor={`${id}-group`}>{t("quickFormGroupLabel")}</Label>
                  <Input id={`${id}-group`} list={`${id}-groups`} value={draft.group} placeholder={t("quickFormGroupPlaceholder")}
                    onChange={event => patch({ group: event.target.value })} />
                  <datalist id={`${id}-groups`}>{groups.map(group => <option key={group} value={group} />)}</datalist>
                </div>
                <div className="min-w-0 space-y-2 sm:col-span-2">
                  <Label htmlFor={`${id}-tags`}>{t("quickFormTagsLabel")}</Label>
                  <ServerTagCombobox id={`${id}-tags`} value={newTag} onValueChange={setNewTag} availableTags={tags}
                    selectedTags={draft.tags} onAddTag={tag => patch({ tags: withTag(tag) })}
                    placeholder={t("quickFormTagsPlaceholder")} createLabel={tag => t("quickFormCreateTag", { tag })} />
                </div>
                {draft.tags.length > 0 && <div className="flex min-w-0 flex-wrap gap-1.5 sm:col-span-2">
                  {draft.tags.map(tag => <button key={tag} type="button" title={tag} aria-label={t("removeTag", { tag })}
                    className="inline-flex max-w-full items-center gap-1 rounded-md bg-muted px-2 py-1 text-xs hover:bg-accent"
                    onClick={() => patch({ tags: draft.tags.filter(item => item !== tag) })}>
                    <span className="truncate">{tag}</span><X className="size-3 shrink-0" />
                  </button>)}
                </div>}
              </div>
              <div className="flex items-center justify-between gap-4 border-t border-divider py-4">
                <div><Label htmlFor={`${id}-automatic-maintenance`}>{t("automaticMaintenance")}</Label><p className="mt-1 text-xs text-muted-foreground">{t("automaticMaintenanceHint")}</p></div>
                <Switch id={`${id}-automatic-maintenance`} checked={draft.automaticMaintenance} onCheckedChange={automaticMaintenance => patch({ automaticMaintenance })} />
              </div>
              <Disclosure
                open={advanced}
                onToggle={event => setAdvanced(event.currentTarget.open)}
                className="py-4"
                summaryClassName="text-sm font-medium text-foreground"
                contentClassName="mt-4 space-y-4"
                summary={t("advancedConnection")}
              >
                {advanced && <JumpServerSelector api={api} serverId={editing ? target.server.id : undefined}
                  value={draft.jumpServer} onChange={jumpServer => patch({ jumpServer })} />}
                <div className="space-y-2">
                  <Label htmlFor={`${id}-description`}>{t("quickFormDescriptionLabel")}</Label>
                  <Textarea id={`${id}-description`} rows={3} value={draft.description}
                    onChange={event => patch({ description: event.target.value })} />
                </div>
              </Disclosure>
            </fieldset>
          </div>
          <div className="shrink-0 space-y-2 border-t px-5 py-3">
            {error && <p role="alert" className="max-h-24 overflow-auto text-sm text-negative [overflow-wrap:anywhere]">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" disabled={busy} onClick={requestClose}>{t("quickFormCancelButton")}</Button>
              <Button type="submit" disabled={busy || keyPending}>{t(saving ? "formSaveButtonLoading" : "quickFormSaveButton")}</Button>
            </div>
          </div>
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmDialog open={discard} onOpenChange={setDiscard} title={t("discardDraft")}
      description={t("discardDraftHint")} confirmText={t("discard")} variant="destructive" onConfirm={onClose} />
  </>
}
