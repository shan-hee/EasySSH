import { ListScroll } from "@/components/ui/scroll-area"
import { PrivateKeyInput } from "@/components/servers/private-key-input"

import * as React from "react"

import { Key, Loader2, Trash2, Copy, Eye, Plus } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Input, SearchInput } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
} from "@/components/ui/form-dialog"

import { useClientAuth } from "@/components/client-auth-provider"
import { useSystemConfig } from "@/contexts/system-config-context"

import type * as sshKeysApi from "@/lib/api/ssh-keys"
import { getEffectiveLocale, getEffectiveTimezone, formatInTimezone } from "@/utils/datetime"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"

import { toast } from "sonner"
import { useTranslation } from "react-i18next"

import { getErrorMessage } from "@/lib/error-utils"

type SSHKeyManagerApi = sshKeysApi.SSHKeyApi & {
  generate?: typeof sshKeysApi.generateSSHKey
}

export function AccountSSHKeys({ api }: { api: SSHKeyManagerApi }) {
  const { t: tAccount } = useTranslation("accountSettings")
  const { t: tServers } = useTranslation("servers")
  const { confirm: requestConfirm, confirmDialog } = useConfirmDialog()
  const { user } = useClientAuth()
  const { config } = useSystemConfig()
  const effectiveLocale = getEffectiveLocale(user, config), effectiveTimezone = getEffectiveTimezone(user, config)
  // SSH密钥管理状态
  const [loadedKeys, setSshKeys] = React.useState<sshKeysApi.SSHKey[] | null>(null)
  const sshKeys = loadedKeys ?? []
  const [query, setQuery] = React.useState("")
  const search = query.trim().toLowerCase()
  const visibleKeys = search
    ? sshKeys.filter(key => [key.name, key.algorithm, key.fingerprint].some(value => value.toLowerCase().includes(search)))
    : sshKeys
  const [sshKeysLoading, setSshKeysLoading] = React.useState(true)
  const [loadError, setLoadError] = React.useState("")
  const [revealed, setRevealed] = React.useState(false)
  const { t: common } = useTranslation("common")
  const revision = React.useRef(0)
  const [generateDialogOpen, setGenerateDialogOpen] = React.useState(false)
  const [importDialogOpen, setImportDialogOpen] = React.useState(false)
  const [viewKeyDialogOpen, setViewKeyDialogOpen] = React.useState(false)
  const [selectedKey, setSelectedKey] = React.useState<sshKeysApi.SSHKey | sshKeysApi.SSHKeyWithPrivateKey | null>(null)
  const [generateForm, setGenerateForm] = React.useState({
    name: "",
    algorithm: "ed25519" as "rsa" | "ed25519",
    key_size: 2048,
  })
  const [importForm, setImportForm] = React.useState({
    name: "",
    private_key: "",
    passphrase: "",
  })
  const [generateLoading, setGenerateLoading] = React.useState(false)
  const [importLoading, setImportLoading] = React.useState(false)

  // 加载SSH密钥列表
  const loadSSHKeys = React.useCallback(async () => {
    const request = ++revision.current
    setSshKeysLoading(true)
    try {
      const keys = await api.list()
      if (revision.current !== request) return
      setSshKeys(keys)
      setLoadError("")
    } catch (error: unknown) {
      if (revision.current === request) setLoadError(getErrorMessage(error, tAccount("sshKeysLoadFailed")))
    } finally {
      if (revision.current === request) setSshKeysLoading(false)
    }
  }, [api, tAccount])

  // 生成SSH密钥
  const handleGenerateKey = React.useCallback(async () => {
    if (!api.generate) return
    if (!generateForm.name.trim()) {
      toast.error(tAccount("sshKeyToastNameRequired"))
      return
    }

    setGenerateLoading(true)
    try {
      const newKey = await api.generate(generateForm)
      toast.success(tAccount("sshKeyToastGenerateSuccess"))
      setRevealed(false)
      setSelectedKey(newKey)
      setViewKeyDialogOpen(true)
      setGenerateDialogOpen(false)
      setQuery("")
      setGenerateForm({ name: "", algorithm: "ed25519", key_size: 2048 })
      void loadSSHKeys()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, tAccount("sshKeyToastGenerateFailed")))
    } finally {
      setGenerateLoading(false)
    }
  }, [api, generateForm, loadSSHKeys, tAccount])

  // 导入SSH密钥
  const handleImportKey = React.useCallback(async () => {
    if (!importForm.name.trim()) {
      toast.error(tAccount("sshKeyToastNameRequired"))
      return
    }
    if (!importForm.private_key.trim()) {
      toast.error(tAccount("sshKeyToastPrivateKeyRequired"))
      return
    }

    setImportLoading(true)
    try {
      await api.import(importForm)
      toast.success(tAccount("sshKeyToastImportSuccess"))
      setImportDialogOpen(false)
      setQuery("")
      setImportForm({ name: "", private_key: "", passphrase: "" })
      void loadSSHKeys()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, tAccount("sshKeyToastImportFailed")))
    } finally {
      setImportLoading(false)
    }
  }, [api, importForm, loadSSHKeys, tAccount])

  // 删除SSH密钥
  const handleDeleteKey = React.useCallback(async (keyId: string, keyName: string) => {
    const confirmed = await requestConfirm({
      description: tAccount("sshKeyConfirmDelete", { name: keyName }),
      variant: "destructive",
    })
    if (!confirmed) {
      return
    }

    try {
      await api.delete(keyId)
      setSshKeys(current => current?.filter(key => key.id !== keyId) ?? null)
      toast.success(tAccount("sshKeyToastDeleteSuccess"))
      void loadSSHKeys()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, tAccount("sshKeyToastDeleteFailed")))
    }
  }, [api, loadSSHKeys, requestConfirm, tAccount])

  // 复制到剪贴板
  const handleCopyToClipboard = React.useCallback(async (text: string, label: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(tAccount("copyToastSuccess", { label }))
    } catch {
      toast.error(tAccount("copyToastFailed"))
    }
  }, [tAccount])

  React.useEffect(() => {
    void loadSSHKeys()
    return () => { revision.current += 1 }
  }, [loadSSHKeys])
  React.useEffect(() => {
    const refresh = (event: Event) => {
      if (event instanceof CustomEvent && event.detail?.serversChanged === false) return
      void loadSSHKeys()
    }
    window.addEventListener("easyssh:sync-applied", refresh)
    return () => window.removeEventListener("easyssh:sync-applied", refresh)
  }, [loadSSHKeys])
  const oneTime = selectedKey !== null && "private_key" in selectedKey
  const closeKey = () => {
    setViewKeyDialogOpen(false)
    setSelectedKey(null)
    setRevealed(false)
  }

  return (
    <>
      {confirmDialog}
      <div className="flex min-w-0 flex-1 flex-col">
        <section className="flex min-w-0 flex-1 flex-col">
          <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
            <SearchInput
              className="h-9 flex-1 basis-52 sm:max-w-xs"
              aria-label={tAccount("sshSearch")}
              placeholder={tAccount("sshSearch")}
              value={query}
              onChange={event => setQuery(event.target.value)}
              clearAction={{ label: common("clearSearch"), onClear: () => setQuery("") }}
            />
            <div className="ml-auto flex flex-wrap gap-2">
              {api.generate && <Button onClick={() => setGenerateDialogOpen(true)}>
                <Plus />{tAccount("sshGenerateButton")}
              </Button>}
              <Button
                variant={api.generate ? "outline" : "default"}
                onClick={() => setImportDialogOpen(true)}
              >
                {tAccount("sshImportButton")}
              </Button>
            </div>
          </div>

          {loadError && (
            <div role="alert" className="mb-3 space-y-2">
              <p className="break-words text-sm text-negative">{loadError}</p>
              <Button variant="outline" size="sm" disabled={sshKeysLoading} onClick={() => void loadSSHKeys()}>{common("retry")}</Button>
            </div>
          )}
          {sshKeysLoading && loadedKeys === null ? (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
          ) : sshKeys.length === 0 ? !loadError && (
            <div className="text-center py-8 text-muted-foreground">
              <Key className="mx-auto mb-3 size-6" />
              <p className="text-sm">
                {tAccount("sshEmptyTitle")}
              </p>
              <FormDialogHint ariaLabel={tAccount(api.generate ? "sshEmptyDescription" : "sshEmptyImportDescription")}>
                {tAccount(api.generate ? "sshEmptyDescription" : "sshEmptyImportDescription")}
              </FormDialogHint>
            </div>
          ) : visibleKeys.length === 0 ? (
            <div className="flex flex-wrap items-center justify-center gap-3 py-10 text-sm text-muted-foreground">
              {tAccount("sshNoMatch")}
              <Button variant="outline" size="sm" onClick={() => setQuery("")}>{common("clearSearch")}</Button>
            </div>
          ) : (
            <ListScroll outside aria-busy={sshKeysLoading} key={query} className="min-h-44 grow basis-0" contentClassName="divide-y divide-divider">
              {visibleKeys.map((key) => (
                <div key={key.id} className="py-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1 basis-52">
                      <div className="flex items-center gap-2 mb-1">
                        <p className="break-words text-sm font-medium">{key.name}</p>
                        <span className="shrink-0 text-xs text-muted-foreground">
                          {key.algorithm.toUpperCase()}
                          {key.key_size ? ` ${key.key_size}` : ""}
                        </span>
                      </div>
                      <p className="break-all font-mono text-xs text-muted-foreground dark:text-detail-foreground">
                        {key.fingerprint}
                      </p>
                      <p className="text-xs text-muted-foreground mt-1">
                        {tAccount("sshCreatedAt", {
                          date: formatInTimezone(
                            key.created_at,
                            { year: "numeric", month: "2-digit", day: "2-digit" },
                            effectiveLocale,
                            effectiveTimezone,
                          ),
                        })}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-1">
                      <Button variant="ghost" size="sm" aria-label={tAccount("sshViewDialogTitle")} title={tAccount("sshViewDialogTitle")} onClick={() => { setSelectedKey(key); setViewKeyDialogOpen(true) }}>
                        <Eye className="h-4 w-4" />
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() =>
                          handleCopyToClipboard(
                            key.public_key,
                            tAccount("sshPublicKeyLabel"),
                          )
                        }
                      >
                        <Copy className="h-4 w-4" />
                        {tAccount("sshCopyPublicKeyButton")}
                      </Button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="text-muted-foreground hover:text-negative focus-visible:text-negative"
                        aria-label={tAccount("sshDeleteKeyButton")}
                        title={tAccount("sshDeleteKeyButton")}
                        onClick={() => handleDeleteKey(key.id, key.name)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    </div>
                  </div>
                </div>
              ))}
            </ListScroll>
          )}
        </section>

        {/* 生成密钥对话框 */}
        <Dialog open={generateDialogOpen} onOpenChange={open => { if (!generateLoading) setGenerateDialogOpen(open) }}>
          <DialogContent showCloseButton={!generateLoading} dismissOnEscape={!generateLoading} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(30rem,calc(100dvh-2rem))] sm:max-w-md`}>
            <FormDialogHeader
              icon={<Key className="size-4" />}
              title={tAccount("sshGenerateDialogTitle")}
              description={tAccount("sshGenerateDialogDescription")}
            />
            <FormDialogBody disabled={generateLoading}>
              <div className="space-y-1.5">
                <Label htmlFor="gen-name" className="text-xs font-medium">
                  {tAccount("sshGenerateNameLabel")}
                </Label>
                <Input
                  id="gen-name"
                  className="h-9 bg-background text-sm"
                  placeholder={tAccount("sshGenerateNamePlaceholder")}
                  value={generateForm.name}
                  onChange={(e) =>
                    setGenerateForm({ ...generateForm, name: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label htmlFor="gen-algorithm" className="text-xs font-medium">
                    {tAccount("sshGenerateAlgorithmLabel")}
                  </Label>
                  <FormDialogHint ariaLabel={tAccount("sshGenerateAlgorithmEd25519Hint")}>
                    {tAccount("sshGenerateAlgorithmEd25519Hint")}
                  </FormDialogHint>
                </div>
                <Select
                  value={generateForm.algorithm}
                  onValueChange={(value: "rsa" | "ed25519") =>
                    setGenerateForm({ ...generateForm, algorithm: value })
                  }
                >
                  <SelectTrigger id="gen-algorithm" className="h-9 w-full bg-background">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="ed25519">
                      {tAccount("sshGenerateAlgorithmOptionEd25519")}
                    </SelectItem>
                    <SelectItem value="rsa">
                      {tAccount("sshGenerateAlgorithmOptionRsa")}
                    </SelectItem>
                  </SelectContent>
                </Select>
              </div>
              {generateForm.algorithm === "rsa" && (
                <div className="space-y-1.5">
                  <Label htmlFor="gen-keysize" className="text-xs font-medium">
                    {tAccount("sshGenerateKeySizeLabel")}
                  </Label>
                  <Select
                    value={generateForm.key_size.toString()}
                    onValueChange={(value) =>
                      setGenerateForm({
                        ...generateForm,
                        key_size: parseInt(value),
                      })
                    }
                  >
                    <SelectTrigger id="gen-keysize" className="h-9 w-full bg-background">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="2048">
                        {tAccount("sshGenerateKeySizeOption2048")}
                      </SelectItem>
                      <SelectItem value="4096">
                        {tAccount("sshGenerateKeySizeOption4096")}
                      </SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              )}
            </FormDialogBody>
            <FormDialogFooter>
              <Button
                variant="outline"
                size="sm"
                onClick={() => setGenerateDialogOpen(false)}
                disabled={generateLoading}
              >
                {tAccount("sshDialogCancel")}
              </Button>
              <Button size="sm" onClick={handleGenerateKey} disabled={generateLoading}>
                {generateLoading && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {tAccount("sshGenerateSubmit")}
              </Button>
            </FormDialogFooter>
          </DialogContent>
        </Dialog>

        {/* 导入密钥对话框 */}
        <Dialog open={importDialogOpen} onOpenChange={open => { if (importLoading) return; setImportDialogOpen(open); if (!open) setImportForm({ name: "", private_key: "", passphrase: "" }) }}>
          <DialogContent showCloseButton={!importLoading} dismissOnEscape={!importLoading} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-xl`}>
            <FormDialogHeader
              icon={<Key className="size-4" />}
              title={tAccount("sshImportDialogTitle")}
              description={tAccount("sshImportDialogDescription")}
            />
            <FormDialogBody disabled={importLoading}>
              <div className="space-y-1.5">
                <Label htmlFor="imp-name" className="text-xs font-medium">
                  {tAccount("sshImportNameLabel")}
                </Label>
                <Input
                  id="imp-name"
                  className="h-9 bg-background text-sm"
                  disabled={importLoading}
                  placeholder={tAccount("sshImportNamePlaceholder")}
                  value={importForm.name}
                  onChange={(e) =>
                    setImportForm({ ...importForm, name: e.target.value })
                  }
                />
              </div>
              <div className="space-y-1.5">
                <PrivateKeyInput
                  id="imp-key"
                  label={tAccount("sshImportPrivateKeyLabel")}
                  hint={tAccount("sshImportPrivateKeyHint")}
                  placeholder={tAccount("sshImportPrivateKeyPlaceholder")}
                  value={importForm.private_key}
                  disabled={importLoading}
                  onChange={private_key => setImportForm({ ...importForm, private_key })}
                />
              </div>
              <div className="space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label htmlFor="imp-passphrase" className="text-xs font-medium">{tServers("keyPassphraseLabel")}</Label>
                  <FormDialogHint ariaLabel={tServers("keyPassphraseHint")}>{tServers("keyPassphraseHint")}</FormDialogHint>
                </div>
                <Input id="imp-passphrase" className="h-9 bg-background text-sm" disabled={importLoading} type="password" autoComplete="off" data-bwignore="true" value={importForm.passphrase} onChange={e => setImportForm({ ...importForm, passphrase: e.target.value })} />
              </div>
            </FormDialogBody>
            <FormDialogFooter>
              <Button
                variant="outline"
                size="sm"
                onClick={() => { setImportDialogOpen(false); setImportForm({ name: "", private_key: "", passphrase: "" }) }}
                disabled={importLoading}
              >
                {tAccount("sshDialogCancel")}
              </Button>
              <Button size="sm" onClick={handleImportKey} disabled={importLoading}>
                {importLoading && (
                  <Loader2 className="mr-1.5 size-3.5 animate-spin" />
                )}
                {tAccount("sshImportSubmit")}
              </Button>
            </FormDialogFooter>
          </DialogContent>
        </Dialog>

        {/* 已有密钥展示公钥；新生成密钥同时展示一次性私钥。 */}
        <Dialog open={viewKeyDialogOpen} onOpenChange={open => { if (!open && !oneTime) closeKey() }}>
          <DialogContent showCloseButton={!oneTime} className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(42rem,calc(100dvh-2rem))] sm:max-w-2xl`}>
            <FormDialogHeader
              icon={<Key className="size-4" />}
              title={tAccount("sshViewDialogTitle")}
              description={tAccount(selectedKey && "private_key" in selectedKey ? "sshViewDialogDescription" : "sshPublicKeyDescription")}
            />
            {selectedKey && (
              <>
                <FormDialogBody>
                  <div className="min-w-0 space-y-1">
                    <p className="break-words font-medium">{selectedKey.name}</p>
                    <p className="text-xs text-muted-foreground">{selectedKey.algorithm.toUpperCase()}{selectedKey.key_size ? ` ${selectedKey.key_size}` : ""}</p>
                    <p className="break-all font-mono text-xs text-muted-foreground dark:text-detail-foreground">{selectedKey.fingerprint}</p>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <Label className="text-xs font-medium">{tAccount("sshViewPublicKeyLabel")}</Label>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="h-7 px-2 text-xs"
                        onClick={() =>
                          handleCopyToClipboard(
                            selectedKey.public_key,
                            tAccount("sshPublicKeyLabel"),
                          )
                        }
                      >
                        <Copy className="mr-1 size-3.5" />
                        {tAccount("sshCopyButtonLabel")}
                      </Button>
                    </div>
                    <Textarea
                      className="min-w-0 field-sizing-fixed min-h-[80px] bg-muted/35 font-mono text-xs md:text-xs"
                      aria-label={tAccount("sshViewPublicKeyLabel")}
                      value={selectedKey.public_key}
                      readOnly
                    />
                  </div>
                  {"private_key" in selectedKey && <>
                    <div className="space-y-2">
                      <div className="flex items-center justify-between gap-1">
                        <Label className="text-xs font-medium">{tAccount("sshViewPrivateKeyLabel")}</Label>
                        <Button className="ml-auto h-7 px-2 text-xs" size="sm" variant="ghost" aria-pressed={revealed} onClick={() => setRevealed(!revealed)}>
                          {tAccount(revealed ? "hideSecret" : "showSecret")}
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-7 px-2 text-xs"
                          onClick={() =>
                            handleCopyToClipboard(
                              selectedKey.private_key ?? "",
                              tAccount("sshPrivateKeyLabel"),
                            )
                          }
                        >
                          <Copy className="mr-1 size-3.5" />
                          {tAccount("sshCopyButtonLabel")}
                        </Button>
                      </div>
                      <Textarea
                        className="min-w-0 field-sizing-fixed min-h-[180px] bg-muted/35 font-mono text-xs md:text-xs"
                        aria-label={tAccount("sshViewPrivateKeyLabel")}
                        value={revealed ? selectedKey.private_key : "••••••••••••••••"}
                        readOnly
                      />
                    </div>
                    <div className="rounded-md bg-muted p-3">
                      <p className="text-xs leading-5 text-caution">
                        {tAccount("sshViewPrivateKeyWarning")}
                      </p>
                    </div>
                  </>}
                </FormDialogBody>
                <FormDialogFooter>
                  <Button size="sm" onClick={closeKey}>
                    {tAccount("private_key" in selectedKey ? "sshViewIHaveSavedButton" : "sshViewCloseButton")}
                  </Button>
                </FormDialogFooter>
              </>
            )}
          </DialogContent>
        </Dialog>
      </div>
    </>
  )
}
