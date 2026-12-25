import { useState } from "react"
import { useTranslation } from "react-i18next"
import { LoaderCircle, Save, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { CreatableCombobox } from "@/components/ui/creatable-combobox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import type { Script } from "@/lib/api"
import { getErrorMessage } from "@/lib/error-utils"
import type { ScriptsPageAdapters } from "./scripts-page"

interface ScriptEditorProps {
  script: Script | null
  tags: { label: string; value: string }[]
  client: ScriptsPageAdapters["scripts"]
  onSaved: () => Promise<void>
  onClose: () => void
}

export function ScriptEditor({ script, tags, client, onSaved, onClose }: ScriptEditorProps) {
  const { t } = useTranslation("scripts")
  const { confirm, confirmDialog } = useConfirmDialog()
  const [name, setName] = useState(script?.name ?? "")
  const [description, setDescription] = useState(script?.description ?? "")
  const [content, setContent] = useState(script?.content ?? "")
  const [selected, setSelected] = useState(script?.tags ?? [])
  const [tag, setTag] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const language = script?.language || "bash"
  const dirty = name !== (script?.name ?? "") || description !== (script?.description ?? "") ||
    content !== (script?.content ?? "") || Boolean(tag.trim()) ||
    selected.length !== (script?.tags?.length ?? 0) || selected.some((value, index) => script?.tags?.[index] !== value)

  async function close() {
    if (saving) return
    if (!dirty || await confirm({
      title: t("discardTitle"),
      description: t("discardDescription"),
      confirmText: t("discard"),
      variant: "destructive",
    })) onClose()
  }

  async function save() {
    if (saving) return
    if (!name.trim() || !content.trim()) {
      setError(t("toastFormIncomplete"))
      return
    }
    const data = {
      name: name.trim(), description: description.trim(), content, language,
      tags: Array.from(new Set([...selected, tag.trim()].filter(Boolean))),
    }
    setSaving(true)
    setError("")
    try {
      if (script) {
        await client.update(script.id, data)
      } else {
        await client.create(data)
      }
      toast.success(t(script ? "toastUpdateSuccess" : "toastCreateSuccess"))
      onClose()
      void onSaved()
    } catch (cause) {
      setError(getErrorMessage(cause, t(script ? "toastUpdateFailed" : "toastCreateFailed")))
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) void close() }}>
      <DialogContent dismissOnEscape={!saving} showCloseButton={!saving} className="flex min-w-0 flex-col sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>{t(script ? "editDialogTitle" : "createDialogTitle")}</DialogTitle>
          <DialogDescription className="sr-only">{t("fieldContentHint")}</DialogDescription>
        </DialogHeader>
        <fieldset disabled={saving} aria-busy={saving} className="scrollbar-custom min-h-0 min-w-0 space-y-4 overflow-auto p-1 [scrollbar-gutter:stable]">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="script-name">{t("fieldNameLabel")}<span aria-hidden="true" className="text-negative">*</span></Label>
              <Input id="script-name" value={name} required aria-invalid={!!error && !name.trim()}
                aria-describedby={error && !name.trim() ? "script-form-error" : undefined} placeholder={t("fieldNamePlaceholder")} onChange={event => setName(event.target.value)} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="script-description">{t("fieldDescriptionLabel")}</Label>
              <Input id="script-description" value={description} placeholder={t("fieldDescriptionPlaceholder")}
                onChange={event => setDescription(event.target.value)} />
            </div>
          </div>
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="script-content">{t("fieldContentLabel")}<span aria-hidden="true" className="text-negative">*</span></Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                <code>{language}</code> · {t("lines", { count: content ? content.split("\n").length : 0 })}
              </span>
            </div>
            <Textarea id="script-content" value={content} required wrap="off" spellCheck={false}
              autoCapitalize="off" autoCorrect="off" dir="ltr" aria-invalid={!!error && !content.trim()} aria-describedby={error && !content.trim() ? "script-content-hint script-form-error" : "script-content-hint"}
              className="scrollbar-custom h-[36dvh] min-h-44 resize-y field-sizing-fixed bg-muted/40 font-mono text-sm leading-6"
              onChange={event => setContent(event.target.value)} />
            <p id="script-content-hint" className="text-xs leading-5 text-muted-foreground">{t("fieldContentHint")}</p>
          </div>
          <div className="space-y-2">
            <Label htmlFor="script-tags">{t("fieldTagsLabel")}</Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {selected.map(value => (
                <Button key={value} size="sm" variant="secondary" className="max-w-full" title={value}
                  aria-label={t("removeTag", { tag: value })}
                  onClick={() => setSelected(selected.filter(item => item !== value))}>
                  <span className="truncate">{value}</span><X />
                </Button>
              ))}
              <CreatableCombobox id="script-tags" value={tag} onValueChange={setTag}
                className="min-w-0 flex-auto" options={tags.filter(item => !selected.includes(item.value))}
                placeholder={t("tagsInputPlaceholder")} onSelect={value => {
                  const next = value.trim()
                  if (next && !selected.includes(next)) setSelected([...selected, next])
                  setTag("")
                }} />
            </div>
          </div>

        </fieldset>
        {error && <p id="script-form-error" role="alert" className="text-sm leading-5 text-negative [overflow-wrap:anywhere]">{error}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={saving}>{t("dialogCancel")}</Button>
          <Button onClick={save} disabled={saving || !dirty} aria-busy={saving}>
            {saving ? <LoaderCircle className="motion-safe:animate-spin" /> : <Save />}
            {t(script ? "editDialogSave" : "dialogCreateSubmit")}
          </Button>
        </DialogFooter>
        {confirmDialog}
      </DialogContent>
    </Dialog>
  )
}
