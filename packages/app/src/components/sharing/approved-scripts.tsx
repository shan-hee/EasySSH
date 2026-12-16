import { useConfirmDialog } from "@/hooks/use-confirm-dialog"
import { useState } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { ScrollText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { apiFetch } from "@/lib/api-client"
import { openWorkspaceTask } from "@/lib/workspace-task-navigation"
import type { components } from "@/generated/openapi"

type Script = components["schemas"]["AvailableScript"]
export function ApprovedScripts({ serverId, compact = false }: { serverId: string; compact?: boolean }) {
  const { t } = useTranslation("sharing")
  const { confirm, confirmDialog } = useConfirmDialog()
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
  return (
    <>
      {confirmDialog}
      <Button variant={compact ? "ghost" : "outline"} size={compact ? "icon-sm" : "default"} title={t("approvedScripts")} aria-label={t("approvedScripts")} onClick={() => setOpen(true)}>
        {compact ? <ScrollText className="size-3.5" /> : t("approvedScripts")}
      </Button>
      <Dialog open={open} onOpenChange={value => { if (!value && !busy) close() }}>
        <DialogContent showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{t("approvedScripts")}</DialogTitle>
          </DialogHeader>
          {(error || query.error) && (
            <p role="alert" className="text-sm text-destructive">
              {error || query.error?.message}
            </p>
          )}
          <Button
            variant="ghost"
            disabled={busy || query.isFetching}
            onClick={() => void query.refetch()}
          >
            {t("refresh")}
          </Button>
          {query.isPending ? (
            <p>{t("opening")}</p>
          ) : (
            <select
              aria-label={t("approvedScripts")}
              disabled={busy || query.isError}
              className="w-full rounded-md border bg-background p-2 text-sm"
              value={selected?.id ?? ""}
              onChange={(e) => {
                setSelected(
                  query.data?.find((s) => s.id === e.target.value) ?? null,
                )
                setError("")
                setParameters({})
                setTask("")
              }}
            >
              <option value="">{t("selectScript")}</option>
              {query.data?.map((s) => (
                <option value={s.id} key={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          )}
          {query.isSuccess && selected && !available && <p role="alert" className="text-sm text-caution">{t("scriptChanged")}</p>}
          {selected && available && (
            <form
              className="space-y-3"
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
              <p className="text-sm text-muted-foreground">
                {selected.description}
              </p>
              {Object.entries(selected.parameters).map(([name, rule]) => (
                <label key={name} className="block space-y-1 text-sm">
                  {name}
                  {rule.required ? " *" : ""}
                  {rule.values?.length ? (
                    <select
                      className="block w-full rounded border bg-background p-2"
                      required={rule.required}
                      value={parameters[name] ?? ""}
                      onChange={(e) =>
                        setParameters({ ...parameters, [name]: e.target.value })
                      }
                    >
                      <option value="">{t("selectValue")}</option>
                      {rule.values.map((v) => (
                        <option key={v}>{v}</option>
                      ))}
                    </select>
                  ) : (
                    <Input
                      required={rule.required}
                      value={parameters[name] ?? ""}
                      onChange={(e) =>
                        setParameters({ ...parameters, [name]: e.target.value })
                      }
                    />
                  )}
                </label>
              ))}
              <Button type="submit" disabled={busy || !query.isSuccess || query.isFetching}>
                {t("execute")}
              </Button>
            </form>
          )}
          {task && (
            <Button
              variant="outline"
              onClick={() => {
                close()
                openWorkspaceTask(task)
              }}
            >
              {t("viewTask")}
            </Button>
          )}
        </DialogContent>
      </Dialog>
    </>
  )
}
