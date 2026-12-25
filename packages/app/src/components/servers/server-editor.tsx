import { useId, useState } from "react"
import { useTranslation } from "react-i18next"
import { Copy, Loader2, Pencil, Server as ServerIcon, SlidersHorizontal, Terminal, Trash2, Zap } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogHint,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { authMethodLabelKey, normalizeSSHAuthMethod, requiresPassword, requiresPrivateKey, SSH_AUTH_METHODS } from "@/lib/ssh-auth-methods"
import { getErrorMessage } from "@/lib/error-utils"
import type { Server } from "@/lib/server-types"
import type { SSHKeyApi } from "@/lib/api/ssh-keys"
import { JumpServerSelector, type JumpServerApi } from "./jump-server-selector"
import { ServerTagCombobox } from "./server-tag-combobox"
import { SSHKeySelector } from "./ssh-key-selector"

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
    clearPassword: false,
    tags: server?.tags ?? [],
    description: server?.description ?? "",
    group: server?.group ?? "",
    jumpServer: server?.jump_server_id ?? "",
  }
}

export type ServerDraft = ReturnType<typeof initialDraft>

export function ServerEditor({ target, api, groups, tags, onSave, onSaveAndConnect, onClose, restoreFocus }: {
  target: ServerEditorTarget
  api: JumpServerApi & { sshKeys: SSHKeyApi }
  groups: string[]
  tags: string[]
  onSave: (draft: ServerDraft) => Promise<Server | void>
  onSaveAndConnect?: (draft: ServerDraft) => Promise<void>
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
  const [activeTab, setActiveTab] = useState("quick")
  const [newTag, setNewTag] = useState("")
  const [tagsExpanded, setTagsExpanded] = useState(false)
  const [keyPending, setKeyPending] = useState(false)
  const [keyBusy, setKeyBusy] = useState(false)
  const [savingAction, setSavingAction] = useState<"save" | "connect" | null>(null)
  const [discard, setDiscard] = useState(false)
  const [error, setError] = useState("")
  const [invalid, setInvalid] = useState("")
  const saving = savingAction !== null
  const busy = saving || keyBusy
  const hasPassword = requiresPassword(draft.authMethod)
  const hasKey = requiresPrivateKey(draft.authMethod)
  const dirty = draft !== initial || !!newTag.trim() || keyPending

  const portValid = /^\d{1,5}$/.test(draft.port) && Number(draft.port) >= 1 && Number(draft.port) <= 65535
  const quickReady = Boolean(draft.host.trim()) && portValid && Boolean(draft.username.trim())
  const advancedCount = (draft.jumpServer ? 1 : 0) + (draft.description.trim() ? 1 : 0)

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

  async function submitDraft(mode: "save" | "connect") {
    if (busy || keyPending) return
    const reject = (field: string, message: string) => {
      setInvalid(field)
      setError(message)
      setActiveTab("quick")
      window.requestAnimationFrame(() => {
        document.getElementById(`${id}-${field}`)?.focus()
      })
    }
    if (!draft.host.trim()) return reject("host", t("quickFormHostRequired"))
    if (!portValid) return reject("port", t("quickFormPortInvalid"))
    if (!draft.username.trim()) return reject("username", t("quickFormUsernameRequired"))
    const normalized: ServerDraft = {
      ...draft,
      host: draft.host.trim(),
      username: draft.username.trim(),
      group: draft.group.trim(),
      name: draft.name.trim(),
      tags: withTag(newTag),
    }

    setSavingAction(mode)
    setError("")
    try {
      if (mode === "connect" && onSaveAndConnect) {
        await onSaveAndConnect(normalized)
      } else {
        await onSave(normalized)
      }
      onClose()
    } catch (cause) {
      setError(getErrorMessage(cause, t(editing ? "toastUpdateFailed" : "toastCreateFailed")))
      setSavingAction(null)
    }
  }

  const headerIcon = editing
    ? <Pencil className="size-4" />
    : target.kind === "duplicate"
      ? <Copy className="size-4" />
      : <ServerIcon className="size-4" />

  const connectionPreview = draft.host.trim()
    ? `${draft.username.trim() ? `${draft.username.trim()}@` : ""}${draft.host.trim()}${draft.port && draft.port !== "22" ? `:${draft.port}` : ""}`
    : ""

  return <>
    <Dialog open onOpenChange={open => { if (!open) requestClose() }}>
      <DialogContent
        showCloseButton={!busy}
        dismissOnEscape={!busy}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(40rem,calc(100dvh-2rem))] sm:max-w-2xl`}
        onEscapeKeyDown={event => { if (event.isComposing || event.keyCode === 229) event.preventDefault() }}
        onCloseAutoFocus={restoreFocus ? event => { event.preventDefault(); restoreFocus() } : undefined}
      >
        <form className="flex min-h-0 flex-1 flex-col" onSubmit={event => { event.preventDefault(); void submitDraft("save") }}>
          <FormDialogHeader
            icon={headerIcon}
            title={t(editing ? "editDialogTitle" : target.kind === "duplicate" ? "duplicateDialogTitle" : "quickFormDialogTitle")}
            description={t(editing ? "editDialogDescription" : target.kind === "duplicate" ? "duplicateDialogDescription" : "quickFormDialogDescription")}
            srOnlyDescription={target.kind !== "duplicate"}
          />

          <FormDialogTabs value={activeTab} onValueChange={tab => {
            setTagsExpanded(false)
            setActiveTab(tab)
          }}>
            <FormDialogTabList ariaLabel={t(editing ? "editDialogTitle" : "quickFormDialogTitle")}>
              <FormDialogTabTrigger
                value="quick"
                icon={<Zap className="size-3.5" />}
                status={invalid ? "error" : quickReady ? "complete" : "none"}
                disabled={busy}
              >
                {t("quickFormTabQuick")}
              </FormDialogTabTrigger>
              <FormDialogTabTrigger
                value="advanced"
                icon={<SlidersHorizontal className="size-3.5" />}
                status={advancedCount > 0 ? "configured" : "none"}
                badge={advancedCount > 0 ? advancedCount : undefined}
                disabled={busy}
              >
                {t("quickFormTabAdvanced")}
              </FormDialogTabTrigger>
            </FormDialogTabList>

            <FormDialogTabContent value="quick" disabled={saving}>
              {/* 核心连接参数 */}
              <div className="space-y-3.5">
                <div className="grid grid-cols-[minmax(0,1fr)_5.25rem] gap-3 sm:grid-cols-[minmax(0,1fr)_6.5rem]">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`${id}-host`} className="text-xs font-medium">
                      {t("quickFormHostLabel")} <span aria-hidden="true" className="text-negative">*</span>
                    </Label>
                    <Input
                      id={`${id}-host`}
                      spellCheck={false}
                      autoCapitalize="none"
                      autoComplete="off"
                      className="h-9 bg-background font-mono text-sm"
                      placeholder={t("quickFormHostPlaceholder")}
                      value={draft.host}
                      aria-invalid={invalid === "host"}
                      onChange={event => patch({ host: event.target.value })}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor={`${id}-port`} className="text-xs font-medium">
                      {t("quickFormPortLabel")} <span aria-hidden="true" className="text-negative">*</span>
                    </Label>
                    <Input
                      id={`${id}-port`}
                      inputMode="numeric"
                      className="h-9 bg-background font-mono text-sm tabular-nums"
                      value={draft.port}
                      aria-invalid={invalid === "port"}
                      onChange={event => patch({ port: event.target.value })}
                    />
                  </div>
                </div>

                {/* 显示信息放在身份字段之前，认证方式变化时不会把它推到更下面。 */}
                <div className="space-y-3">
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor={`${id}-name`} className="text-xs font-medium">
                        {t("quickFormNameLabel")}
                      </Label>
                      <Input
                        id={`${id}-name`}
                        className="h-9 bg-background text-sm"
                        placeholder={t("quickFormNamePlaceholder", { defaultValue: "例如：新加坡生产节点" })}
                        value={draft.name}
                        onChange={event => patch({ name: event.target.value })}
                      />
                    </div>
                    <div className="min-w-0 space-y-1.5">
                      <Label htmlFor={`${id}-group`} className="text-xs font-medium">
                        {t("quickFormGroupLabel")}
                      </Label>
                      <Input
                        id={`${id}-group`}
                        list={`${id}-groups`}
                        className="h-9 bg-background text-sm"
                        value={draft.group}
                        placeholder={t("quickFormGroupPlaceholder")}
                        onChange={event => patch({ group: event.target.value })}
                      />
                      <datalist id={`${id}-groups`}>
                        {groups.map(group => <option key={group} value={group} />)}
                      </datalist>
                    </div>
                  </div>

                  <div className="space-y-2">
                    <Label htmlFor={`${id}-tags`} className="text-xs font-medium">
                      {t("quickFormTagsLabel")}
                    </Label>
                    <ServerTagCombobox
                      id={`${id}-tags`}
                      value={newTag}
                      onValueChange={setNewTag}
                      availableTags={tags}
                      selectedTags={draft.tags}
                      onAddTag={tag => patch({ tags: withTag(tag) })}
                      onRemoveTag={tag => {
                        const remaining = draft.tags.filter(item => item !== tag)
                        if (!remaining.length) setTagsExpanded(false)
                        patch({ tags: remaining })
                      }}
                      expanded={tagsExpanded}
                      onExpandedChange={setTagsExpanded}
                      placeholder={t("quickFormTagsPlaceholder")}
                      createLabel={tag => t("quickFormCreateTag", { tag })}
                    />
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`${id}-username`} className="text-xs font-medium">
                      {t("quickFormUsernameLabel")} <span aria-hidden="true" className="text-negative">*</span>
                    </Label>
                    <Input
                      id={`${id}-username`}
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="root"
                      className="h-9 bg-background text-sm"
                      value={draft.username}
                      aria-invalid={invalid === "username"}
                      onChange={event => patch({ username: event.target.value })}
                    />
                  </div>
                  <div className="min-w-0 space-y-1.5">
                    <Label htmlFor={`${id}-auth`} className="text-xs font-medium">
                      {t("quickFormAuthMethodLabel")}
                    </Label>
                    <Select
                      disabled={keyPending || saving}
                      value={draft.authMethod}
                      onValueChange={value => patch({ authMethod: normalizeSSHAuthMethod(value) })}
                    >
                      <SelectTrigger id={`${id}-auth`} className="h-9 w-full bg-background">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {SSH_AUTH_METHODS.map(method =>
                          <SelectItem key={method} value={method}>{t(authMethodLabelKey(method))}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  </div>
                </div>

                <div className={hasPassword && hasKey ? "grid items-start gap-4 sm:grid-cols-2" : "space-y-3"}>
                  {hasPassword && (
                    <div className="space-y-1.5">
                      <div className="flex h-7 items-center justify-between gap-2">
                        <Label htmlFor={`${id}-password`} className="text-xs font-medium">
                          {t("quickFormPasswordLabel")}
                        </Label>
                        {hasStoredPassword && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="icon-sm"
                            className="size-7 text-muted-foreground hover:text-negative"
                            disabled={busy || draft.clearPassword}
                            aria-label={t("clearStoredPassword")}
                            title={t("clearStoredPassword")}
                            onClick={() => patch({ clearPassword: true, password: "" })}
                          >
                            <Trash2 className="size-3.5" />
                          </Button>
                        )}
                      </div>
                      <Input
                        id={`${id}-password`}
                        type="password"
                        autoComplete="current-password"
                        className="h-9 bg-background text-sm"
                        value={draft.password}
                        aria-invalid={invalid === "password"}
                        onChange={event => patch({ clearPassword: false, password: event.target.value })}
                        placeholder={t(hasStoredPassword && !draft.clearPassword ? "keepPassword" : "quickFormPasswordPlaceholder")}
                      />
                    </div>
                  )}

                  {hasKey && (
                    <div>
                      <SSHKeySelector
                        api={api.sshKeys}
                        value={draft.sshKeyId}
                        onChange={sshKeyId => patch({ sshKeyId })}
                        onPendingChange={setKeyPending}
                        onBusyChange={setKeyBusy}
                      />
                    </div>
                  )}
                </div>
              </div>

            </FormDialogTabContent>

            <FormDialogTabContent value="advanced" disabled={saving}>
              <JumpServerSelector
                api={api}
                serverId={editing ? target.server.id : undefined}
                value={draft.jumpServer}
                onChange={jumpServer => patch({ jumpServer })}
              />
              <div className="space-y-1.5 border-t border-divider pt-4">
                <Label htmlFor={`${id}-description`} className="text-xs font-medium">
                  {t("quickFormDescriptionLabel")}
                </Label>
                <Textarea
                  id={`${id}-description`}
                  rows={4}
                  className="bg-background text-sm"
                  placeholder={t("quickFormDescriptionPlaceholder")}
                  value={draft.description}
                  onChange={event => patch({ description: event.target.value })}
                />
              </div>
            </FormDialogTabContent>
          </FormDialogTabs>

          <FormDialogFooter
            status={error || (
              <FormDialogHint ariaLabel={connectionPreview || t("quickFormFooterHint")}>
                {connectionPreview ? `${t("quickFormFooterHint")} · ${connectionPreview}` : t("quickFormFooterHint")}
              </FormDialogHint>
            )}
            statusTone={error ? "negative" : "muted"}
            statusRole={error ? "alert" : "status"}
          >
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={requestClose}>
              {t("quickFormCancelButton")}
            </Button>
            <Button type="submit" size="sm" disabled={busy || keyPending}>
              {savingAction === "save" ? <Loader2 className="size-3.5 animate-spin" /> : null}
              {t(savingAction === "save" ? "formSaveButtonLoading" : "quickFormSaveButton")}
            </Button>
            {onSaveAndConnect ? (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                disabled={busy || keyPending}
                onClick={() => void submitDraft("connect")}
              >
                {savingAction === "connect"
                  ? <Loader2 className="size-3.5 animate-spin" />
                  : <Terminal className="size-3.5" />}
                {t(savingAction === "connect" ? "quickFormSaveAndConnectLoading" : "quickFormSaveAndConnectButton")}
              </Button>
            ) : null}
          </FormDialogFooter>
        </form>
      </DialogContent>
    </Dialog>
    <ConfirmDialog
      open={discard}
      onOpenChange={setDiscard}
      title={t("discardDraft")}
      description={t("discardDraftHint")}
      confirmText={t("discard")}
      variant="destructive"
      onConfirm={onClose}
    />
  </>
}
