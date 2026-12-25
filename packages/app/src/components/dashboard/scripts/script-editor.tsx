import { useState } from "react"
import { useTranslation } from "react-i18next"
import { FileCode2, LoaderCircle, Pencil, Save, X } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { CreatableCombobox } from "@/components/ui/creatable-combobox"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHeader,
} from "@/components/ui/form-dialog"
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
  const lineCount = content ? content.split("\n").length : 0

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
      <DialogContent
        dismissOnEscape={!saving}
        showCloseButton={!saving}
        className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-3xl`}
      >
        <FormDialogHeader
          icon={script ? <Pencil className="size-4" /> : <FileCode2 className="size-4" />}
          title={t(script ? "editDialogTitle" : "createDialogTitle")}
          description={t("fieldContentHint")}
          srOnlyDescription
        />

        <FormDialogBody disabled={saving}>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="script-name" className="text-xs font-medium">
                {t("fieldNameLabel")} <span aria-hidden="true" className="text-negative">*</span>
              </Label>
              <Input
                id="script-name"
                value={name}
                required
                className="h-9 bg-background text-sm"
                aria-invalid={!!error && !name.trim()}
                aria-describedby={error && !name.trim() ? "script-form-error" : undefined}
                placeholder={t("fieldNamePlaceholder")}
                onChange={event => { setName(event.target.value); setError("") }}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="script-description" className="text-xs font-medium">
                {t("fieldDescriptionLabel")}
              </Label>
              <Input
                id="script-description"
                value={description}
                className="h-9 bg-background text-sm"
                placeholder={t("fieldDescriptionPlaceholder")}
                onChange={event => setDescription(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <Label htmlFor="script-content" className="text-xs font-medium">
                {t("fieldContentLabel")} <span aria-hidden="true" className="text-negative">*</span>
              </Label>
              <span className="text-xs tabular-nums text-muted-foreground">
                <code className="font-mono">{language}</code> · {t("lines", { count: lineCount })}
              </span>
            </div>
            <Textarea
              id="script-content"
              value={content}
              required
              wrap="off"
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              dir="ltr"
              aria-invalid={!!error && !content.trim()}
              aria-describedby={error && !content.trim() ? "script-content-hint script-form-error" : "script-content-hint"}
              className="scrollbar-custom h-[36dvh] min-h-48 resize-y field-sizing-fixed bg-muted/40 font-mono text-sm leading-6"
              onChange={event => { setContent(event.target.value); setError("") }}
            />
            <p id="script-content-hint" className="text-xs leading-5 text-muted-foreground">{t("fieldContentHint")}</p>
          </div>

          <div className="space-y-1.5 border-t border-divider pt-3.5">
            <Label htmlFor="script-tags" className="text-xs font-medium">{t("fieldTagsLabel")}</Label>
            <div className="flex flex-wrap items-center gap-1.5">
              {selected.map(value => (
                <button
                  key={value}
                  type="button"
                  title={value}
                  aria-label={t("removeTag", { tag: value })}
                  className="inline-flex max-w-full items-center gap-1 rounded-md border border-divider bg-muted/60 px-2 py-1 text-xs text-foreground transition-colors hover:bg-surface-hover"
                  onClick={() => setSelected(selected.filter(item => item !== value))}
                >
                  <span className="truncate">{value}</span>
                  <X className="size-3 shrink-0 text-muted-foreground" />
                </button>
              ))}
              <CreatableCombobox
                id="script-tags"
                value={tag}
                onValueChange={setTag}
                className="min-w-0 flex-auto"
                options={tags.filter(item => !selected.includes(item.value))}
                placeholder={t("tagsInputPlaceholder")}
                onSelect={value => {
                  const next = value.trim()
                  if (next && !selected.includes(next)) setSelected([...selected, next])
                  setTag("")
                }}
              />
            </div>
          </div>
        </FormDialogBody>

        <FormDialogFooter
          status={error ? <span id="script-form-error">{error}</span> : (
            <span className="tabular-nums">
              <code className="font-mono">{language}</code> · {t("lines", { count: lineCount })}
            </span>
          )}
          statusTone={error ? "negative" : "muted"}
          statusRole={error ? "alert" : "status"}
        >
          <Button variant="outline" size="sm" onClick={close} disabled={saving}>{t("dialogCancel")}</Button>
          <Button size="sm" onClick={save} disabled={saving || !dirty} aria-busy={saving}>
            {saving ? <LoaderCircle className="size-3.5 motion-safe:animate-spin" /> : <Save className="size-3.5" />}
            {t(script ? "editDialogSave" : "dialogCreateSubmit")}
          </Button>
        </FormDialogFooter>
        {confirmDialog}
      </DialogContent>
    </Dialog>
  )
}
