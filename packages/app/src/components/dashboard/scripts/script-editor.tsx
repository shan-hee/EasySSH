import { useState } from "react"
import { useTranslation } from "react-i18next"
import { LoaderCircle, Plus, Save, Trash2, X } from "lucide-react"
import { toast } from "sonner"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CreatableCombobox } from "@/components/ui/creatable-combobox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Disclosure } from "@/components/ui/disclosure"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Switch } from "@/components/ui/switch"
import { Textarea } from "@/components/ui/textarea"
import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import {
  defaultScriptMetaExtension,
  getAIMCPPreviewSnapshot,
  saveScriptMetaExtension,
  type ScriptLifecycleStatus,
  type ScriptParamSchemaRule,
  type ScriptRiskLevel,
} from "@/lib/ai-mcp-preview"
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
  const [initialMeta] = useState(() =>
    script ? getAIMCPPreviewSnapshot().script_meta[script.id] ?? defaultScriptMetaExtension(script.id) : defaultScriptMetaExtension("new"),
  )
  const [meta, setMeta] = useState(initialMeta)
  const [newParamName, setNewParamName] = useState("")
  const [newParamType, setNewParamType] = useState<ScriptParamSchemaRule["type"]>("string")
  const [newParamDefault, setNewParamDefault] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const language = script?.language || "bash"
  const metaDirty = JSON.stringify(meta) !== JSON.stringify(initialMeta)
  const dirty = name !== (script?.name ?? "") || description !== (script?.description ?? "") ||
    content !== (script?.content ?? "") || Boolean(tag.trim()) || metaDirty ||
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
      let savedId = script?.id
      if (script) {
        await client.update(script.id, data)
      } else {
        const created = await client.create(data)
        savedId = created?.id
      }
      if (savedId) {
        saveScriptMetaExtension({ ...meta, script_id: savedId })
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

          <Disclosure
            className="border-t border-divider pt-4"
            summaryClassName="text-sm font-medium text-foreground"
            contentClassName="mt-4 space-y-4"
            summary={t("aiMeta.sectionTitle")}
          >
            <div className="grid gap-3 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("aiMeta.statusLabel")}</Label>
                <Select value={meta.status} onValueChange={v => setMeta({ ...meta, status: v as ScriptLifecycleStatus })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="published">{t("aiMeta.statusPublished")}</SelectItem>
                    <SelectItem value="draft">{t("aiMeta.statusDraft")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("aiMeta.riskLabel")}</Label>
                <Select value={meta.risk_level} onValueChange={v => setMeta({ ...meta, risk_level: v as ScriptRiskLevel })}>
                  <SelectTrigger className="h-8 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="low">{t("aiMeta.riskLow")}</SelectItem>
                    <SelectItem value="medium">{t("aiMeta.riskMedium")}</SelectItem>
                    <SelectItem value="high">{t("aiMeta.riskHigh")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("aiMeta.timeoutLabel")}</Label>
                <Input
                  type="number"
                  min={5}
                  max={3600}
                  className="h-8 text-xs tabular-nums"
                  value={meta.timeout_seconds}
                  onChange={e => setMeta({ ...meta, timeout_seconds: Math.max(5, Number(e.target.value) || 120) })}
                />
              </div>
            </div>

            <div className="flex items-center justify-between rounded-md border border-divider bg-muted/20 px-3 py-2">
              <div className="space-y-0.5">
                <Label className="text-xs font-medium">{t("aiMeta.idempotentLabel")}</Label>
                <p className="text-[11px] text-muted-foreground">{t("aiMeta.idempotentDesc")}</p>
              </div>
              <Switch checked={meta.idempotent} onCheckedChange={checked => setMeta({ ...meta, idempotent: checked })} />
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs">{t("aiMeta.detailLabel")}</Label>
                <Textarea
                  rows={2}
                  value={meta.description_detail}
                  placeholder={t("aiMeta.detailPlaceholder")}
                  className="text-xs"
                  onChange={e => setMeta({ ...meta, description_detail: e.target.value })}
                />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs">{t("aiMeta.verificationLabel")}</Label>
                <Textarea
                  rows={2}
                  value={meta.verification_hint}
                  placeholder={t("aiMeta.verificationPlaceholder")}
                  className="text-xs"
                  onChange={e => setMeta({ ...meta, verification_hint: e.target.value })}
                />
              </div>
            </div>

            <div className="space-y-2">
              <Label className="text-xs">{t("aiMeta.paramsSchemaLabel")}</Label>
              {meta.params_schema.length > 0 ? (
                <div className="divide-y divide-divider rounded-md border border-divider">
                  {meta.params_schema.map(param => (
                    <div key={param.name} className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <code className="font-mono font-medium">{param.name}</code>
                        <Badge variant="outline" className="h-4 text-[10px] font-normal">{param.type}</Badge>
                        {param.required ? <Badge variant="secondary" className="h-4 text-[10px] font-normal">{t("aiMeta.required")}</Badge> : null}
                        {param.default_value ? <span className="font-mono text-[11px] text-muted-foreground">={param.default_value}</span> : null}
                      </div>
                      <div className="flex items-center gap-2">
                        <label className="flex items-center gap-1 text-[11px] text-muted-foreground">
                          <Checkbox
                            checked={param.required}
                            onCheckedChange={checked =>
                              setMeta({
                                ...meta,
                                params_schema: meta.params_schema.map(item =>
                                  item.name === param.name ? { ...item, required: checked === true } : item,
                                ),
                              })
                            }
                          />
                          {t("aiMeta.required")}
                        </label>
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon-sm"
                          aria-label={param.name}
                          onClick={() =>
                            setMeta({
                              ...meta,
                              params_schema: meta.params_schema.filter(item => item.name !== param.name),
                            })
                          }
                        >
                          <Trash2 className="size-3.5 text-muted-foreground" />
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              ) : null}
              <div className="flex flex-wrap gap-2">
                <Input
                  value={newParamName}
                  placeholder="SERVICE_NAME"
                  className="h-8 w-36 font-mono text-xs"
                  onChange={e => setNewParamName(e.target.value)}
                />
                <Select value={newParamType} onValueChange={v => setNewParamType(v as ScriptParamSchemaRule["type"])}>
                  <SelectTrigger className="h-8 w-28 text-xs"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="string">string</SelectItem>
                    <SelectItem value="integer">integer</SelectItem>
                    <SelectItem value="boolean">boolean</SelectItem>
                    <SelectItem value="enum">enum</SelectItem>
                  </SelectContent>
                </Select>
                <Input
                  value={newParamDefault}
                  placeholder={t("aiMeta.defaultPlaceholder")}
                  className="h-8 min-w-32 flex-1 font-mono text-xs"
                  onChange={e => setNewParamDefault(e.target.value)}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="h-8 text-xs"
                  disabled={!/^[A-Za-z_][A-Za-z0-9_]*$/.test(newParamName.trim())}
                  onClick={() => {
                    const cleanName = newParamName.trim()
                    if (!cleanName || meta.params_schema.some(p => p.name === cleanName)) return
                    setMeta({
                      ...meta,
                      params_schema: [
                        ...meta.params_schema,
                        { name: cleanName, type: newParamType, required: true, default_value: newParamDefault.trim() || undefined },
                      ],
                    })
                    setNewParamName("")
                    setNewParamDefault("")
                  }}
                >
                  <Plus className="size-3.5" />
                  {t("aiMeta.addParam")}
                </Button>
              </div>
            </div>
          </Disclosure>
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
