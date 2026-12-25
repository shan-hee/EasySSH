import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { useId, useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { RefreshCw, ScrollText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogBody,
  FormDialogFooter,
  FormDialogHint,
  FormDialogHeader,
} from "@/components/ui/form-dialog"
import { apiFetch } from "@/lib/api-client"
import { openWorkspaceTask } from "@/lib/workspace-task-navigation"
import type { components } from "@/generated/openapi"

type Script = components["schemas"]["AvailableScript"]
export function ApprovedScripts({ serverId, compact = false }: { serverId: string; compact?: boolean }) {
  const { t } = useTranslation("sharing")
  const { confirm, confirmDialog } = useConfirmDialog()
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [selected, setSelected] = useState<Script | null>(null)
  const [parameters, setParameters] = useState<Record<string, string>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState("")
  const [task, setTask] = useState("")
  const query = useQuery({
    queryKey: ["approvedScripts", serverId],
    enabled: open,
    queryFn: async () => {
      const items: Script[] = []
      let after = ""
      for (;;) {
        const page = await apiFetch<components["schemas"]["ScriptCatalogPage"]>(
          `/scripts/available?${new URLSearchParams({ server_id: serverId, after_id: after, limit: "100" })}`,
        )
        items.push(...page.items)
        if (!page.has_more) break
        if (!page.next_after_id || page.next_after_id === after)
          throw new Error("Invalid script cursor")
        after = page.next_after_id
      }
      return items
    },
  })
  const available = selected && query.data?.some(item => item.id === selected.id && item.version === selected.version)
  const close = () => {
    setOpen(false)
    setSelected(null)
    setParameters({})
    setTask("")
    setError("")
  }
  const errorText = error || query.error?.message || (query.isSuccess && selected && !available ? t("scriptChanged") : "")

  return (
    <>
      {confirmDialog}
      <Button variant={compact ? "ghost" : "outline"} size={compact ? "icon-sm" : "default"} title={t("approvedScripts")} aria-label={t("approvedScripts")} onClick={() => setOpen(true)}>
        {compact ? <ScrollText className="size-3.5" /> : t("approvedScripts")}
      </Button>
      <Dialog open={open} onOpenChange={value => { if (!value && !busy) close() }}>
        <DialogContent showCloseButton={!busy} className={`${FORM_DIALOG_CONTENT_CLASS} sm:max-w-lg`}>
          <FormDialogHeader icon={<ScrollText className="size-4" />} title={t("approvedScripts")} />

          <FormDialogBody>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1 space-y-1.5">
                <div className="flex items-center gap-1">
                  <Label htmlFor={`${formId}-script`} className="text-xs font-medium">{t("selectScript")}</Label>
                  {selected?.description ? (
                    <FormDialogHint ariaLabel={selected.description}>{selected.description}</FormDialogHint>
                  ) : null}
                </div>
                {query.isPending ? (
                  <p className="text-xs text-muted-foreground">{t("opening")}</p>
                ) : (
                  <Select
                    disabled={busy || query.isError}
                    value={selected?.id ?? ""}
                    onValueChange={(value) => {
                      setSelected(query.data?.find((s) => s.id === value) ?? null)
                      setError("")
                      setParameters({})
                      setTask("")
                    }}
                  >
                    <SelectTrigger id={`${formId}-script`} className="h-9 w-full bg-background">
                      <SelectValue placeholder={t("selectScript")} />
                    </SelectTrigger>
                    <SelectContent>
                      {query.data?.map((s) => (
                        <SelectItem value={s.id} key={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="size-9 shrink-0"
                title={t("refresh")}
                aria-label={t("refresh")}
                disabled={busy || query.isFetching}
                onClick={() => void query.refetch()}
              >
                <RefreshCw className={`size-3.5 ${query.isFetching ? "animate-spin" : ""}`} />
              </Button>
            </div>

            {selected && available && (
              <form
                id={formId}
                className="space-y-3 border-t border-divider pt-4"
                inert={busy}
                onSubmit={(e) => {
                  e.preventDefault()
                  if (busy || !query.isSuccess || query.isFetching) return
                  setBusy(true)
                  setError("")
                  void (async () => {
                    for (const [name, rule] of Object.entries(
                      selected.parameters,
                    )) {
                      const value = parameters[name] ?? ""
                      if (new TextEncoder().encode(value).length > rule.max_bytes)
                        throw new Error(
                          t("parameterTooLong", { name, max: rule.max_bytes }),
                        )
                    }
                    if (!await confirm({ title: t("execute"), description: t("confirmScript", { name: selected.name }), confirmText: t("execute") })) return
                    const result = await apiFetch<
                      components["schemas"]["ScriptAccepted"]
                    >(`/scripts/${selected.id}/execute`, {
                      method: "POST",
                      body: {
                        server_ids: [serverId],
                        script_version: selected.version,
                        parameters,
                      },
                    })
                    setTask(result.task_id)
                  })()
                    .catch((e) => setError(String(e)))
                    .finally(() => setBusy(false))
                }}
              >
                {Object.entries(selected.parameters).map(([name, rule]) => (
                  <div key={name} className="space-y-1.5">
                    <Label className="text-xs font-medium">
                      {name}
                      {rule.required ? <span className="text-negative"> *</span> : ""}
                    </Label>
                    {rule.values?.length ? (
                      <Select
                        value={parameters[name] ?? ""}
                        onValueChange={(value) =>
                          setParameters({ ...parameters, [name]: value })
                        }
                      >
                        <SelectTrigger className="h-9 w-full bg-background">
                          <SelectValue placeholder={t("selectValue")} />
                        </SelectTrigger>
                        <SelectContent>
                          {rule.values.map((v) => (
                            <SelectItem key={v} value={v}>{v}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    ) : (
                      <Input
                        className="h-9 bg-background text-sm"
                        required={rule.required}
                        value={parameters[name] ?? ""}
                        onChange={(e) =>
                          setParameters({ ...parameters, [name]: e.target.value })
                        }
                      />
                    )}
                  </div>
                ))}
              </form>
            )}
          </FormDialogBody>

          <FormDialogFooter
            status={errorText || undefined}
            statusTone={query.isSuccess && selected && !available && !error ? "caution" : "negative"}
            statusRole="alert"
          >
            {task && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => {
                  close()
                  openWorkspaceTask(task)
                }}
              >
                {t("viewTask")}
              </Button>
            )}
            <Button type="button" variant="outline" size="sm" disabled={busy} onClick={close}>
              {t("close")}
            </Button>
            {selected && available && (
              <Button type="submit" form={formId} size="sm" disabled={busy || !query.isSuccess || query.isFetching}>
                {t("execute")}
              </Button>
            )}
          </FormDialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
