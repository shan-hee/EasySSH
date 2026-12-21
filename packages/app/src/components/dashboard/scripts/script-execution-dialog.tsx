import { ListScroll } from "@/components/ui/scroll-area"
import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { LoaderCircle, Play } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group"
import type { Script } from "@/lib/api"
import { getErrorMessage } from "@/lib/error-utils"
import { queryKeys } from "@/lib/query-keys"
import { getServerIdentity, loadAllServers } from "@/lib/server-utils"
import type { ScriptsPageProps } from "./scripts-page"

type ScriptExecutionProps = Pick<ScriptsPageProps, "adapters" | "executionRedirectPath" | "onExecutionStarted"> & {
  script: Script
  onClose: () => void
  onRefresh: () => Promise<void>
}

export function ScriptExecutionDialog({
  adapters, script, executionRedirectPath, onExecutionStarted, onClose, onRefresh,
}: ScriptExecutionProps) {
  const { t } = useTranslation("scripts")
  const { t: common } = useTranslation("common")
  const navigate = useNavigate()
  const client = useQueryClient()
  const [unconfirmed, setUnconfirmed] = useState("")
  const [selected, setSelected] = useState(() => new Set<string>())
  const [search, setSearch] = useState("")
  const [mode, setMode] = useState<"parallel" | "sequential">("parallel")
  const [executing, setExecuting] = useState(false)
  const [error, setError] = useState("")
  const servers = useQuery({
    queryKey: queryKeys.scripts.servers,
    queryFn: () => loadAllServers(params => adapters.servers.list(params)),
    refetchOnMount: "always",
  })
  const targets = useMemo(() => {
    const term = search.trim().toLowerCase()
    return (servers.data ?? []).filter(server =>
      !term || server.name?.toLowerCase().includes(term) || server.host.toLowerCase().includes(term),
    )
  }, [servers.data, search])
  // Reuse the existing eligibility gate; it is not a host reachability probe.
  const eligible = (servers.data ?? []).filter(server => server.status === "online")
  const byId = new Map(eligible.map(server => [server.id, server]))
  const chosen = Array.from(selected, id => byId.get(id)).filter(server => server !== undefined)
  const visible = targets.filter(server => server.status === "online")
  const allVisible = visible.length > 0 && visible.every(server => selected.has(server.id))
  const locked = executing || servers.isFetching || Boolean(servers.error) || Boolean(unconfirmed)

  function toggle(ids: string[], checked: boolean) {
    setSelected(previous => {
      const next = new Set(previous)
      for (const id of ids) {
        if (checked) next.add(id)
        else next.delete(id)
      }
      return next
    })
  }

  async function submit() {
    if (locked || !chosen.length || chosen.length !== selected.size) return
    setExecuting(true)
    setError("")
    let runId = ""
    try {
      const task = await adapters.batchTasks.create({
        task_name: `${t("executeTaskPrefix")}: ${script.name}`,
        task_type: "script",
        script_id: script.id,
        script_version: script.version,
        server_ids: chosen.map(server => server.id),
        execution_mode: mode,
      })
      runId = task.id
      const accepted = await adapters.batchTasks.start(task.id)
      runId = accepted.task_run_id
    } catch (cause) {
      // A start timeout is not proof that execution failed. Never create a
      // second batch from the same dialog in that ambiguous state.
      if (runId) {
        setUnconfirmed(runId)
        void client.invalidateQueries({ queryKey: queryKeys.taskCenter.root })
      }
      setError(getErrorMessage(cause, t("toastExecuteFailed")))
      setExecuting(false)
      return
    }
    void client.invalidateQueries({ queryKey: queryKeys.taskCenter.root })
    toast.success(t("toastExecuteStarted"))
    onClose()
    void onRefresh()
    try {
      await onExecutionStarted?.()
    } catch {
      toast.warning(t("refreshAfterStart"))
    }
    if (executionRedirectPath) {
      const path = executionRedirectPath === "/dashboard/tasks" && runId
        ? `/dashboard/tasks?run=${encodeURIComponent(runId)}`
        : executionRedirectPath
      navigate(path)
    }
  }

  return (
    <Dialog open onOpenChange={open => { if (!open && !executing) onClose() }}>
      <DialogContent dismissOnEscape={!executing} showCloseButton={!executing} className="flex flex-col sm:max-w-xl">
        <DialogHeader className="min-w-0 pr-8">
          <DialogTitle>{t("executeDialogTitle")}</DialogTitle>
          <DialogDescription>{script.name}</DialogDescription>
        </DialogHeader>
        <ListScroll outside className="shrink" contentClassName="space-y-3 p-0.5">
          <details className="min-w-0 text-sm">
            <summary className="cursor-pointer font-medium">{t("reviewScript")} · {script.language || "bash"}</summary>
            <pre tabIndex={0} className="mt-2 max-h-48 overflow-auto rounded-md bg-muted p-3 font-mono text-xs leading-5">{script.content}</pre>
          </details>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <Label htmlFor="execution-target">{t("executeSelectServers")}</Label>
            <span role="status" className="text-xs tabular-nums text-muted-foreground">
              {t("executeSelectedSummary", { selected: chosen.length, online: eligible.length })}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <Input type="search" id="execution-target" className="min-w-0 flex-1" placeholder={t("executeSearchPlaceholder")}
              value={search} onChange={event => setSearch(event.target.value)} />
            <Button variant="outline" disabled={locked || !visible.length}
              onClick={() => toggle(visible.map(server => server.id), !allVisible)}>
              {t(allVisible ? "executeUnselectAll" : "executeSelectAll")}
            </Button>
          </div>
          <ListScroll className="max-h-[min(34dvh,21rem)] min-h-12 rounded-md border" contentClassName="divide-y divide-divider">
            {servers.error ? (
              <div className="grid justify-items-start gap-2 p-4 text-sm" role="alert">
                {getErrorMessage(servers.error, t("toastLoadServersFailed"))}
                <Button size="sm" variant="outline" disabled={servers.isFetching}
                  onClick={() => void servers.refetch()}>{common("retry")}</Button>
              </div>
            ) : servers.isPending || !targets.length ? (
              <div role="status" className="px-3 py-5 text-center text-sm text-muted-foreground">
                {t(servers.isPending ? "executeLoadingServers" : search.trim() ? "executeNoMatch" : "executeNoServers")}
              </div>
            ) : targets.map(server => {
              const enabled = server.status === "online"
              const identity = getServerIdentity(server)
              return (
                <label key={server.id} className="flex min-h-12 items-center gap-3 px-3 py-2 text-sm has-[[data-state=checked]]:bg-surface-selected has-[:enabled]:cursor-pointer has-[:enabled]:hover:bg-surface-hover">
                  <Checkbox checked={selected.has(server.id)} disabled={!enabled || locked}
                    onCheckedChange={checked => toggle([server.id], checked === true)} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-medium" title={identity.label}>{identity.label}</span>
                    {identity.hasDistinctName && <code className="block truncate text-xs text-muted-foreground dark:text-detail-foreground" title={identity.address}>{identity.address}</code>}
                  </span>
                  {!enabled && <span className="text-xs text-muted-foreground">{t("notEligible")}</span>}
                </label>
              )
            })}
          </ListScroll>
          {selected.size > 0 && (
            <div className="flex flex-wrap items-center gap-2">
              <details className="min-w-0 flex-1 text-xs">
                <summary className="cursor-pointer font-medium">{t("reviewTargets", { count: selected.size })}</summary>
                <ul className="mt-2 space-y-1 break-all">
                  {chosen.map(server => {
                    const identity = getServerIdentity(server)
                    return <li key={server.id}>{identity.hasDistinctName && `${identity.label} · `}<code>{identity.address}</code></li>
                  })}
                </ul>
              </details>
              <Button variant="ghost" size="sm" disabled={executing || !!unconfirmed} onClick={() => setSelected(new Set())}>
                {t("clearSelection")}
              </Button>
            </div>
          )}
          {chosen.length !== selected.size && <p role="alert" className="text-sm text-destructive">{t("targetsChanged")}</p>}
          <RadioGroup value={mode} aria-label={t("executeMode")} disabled={executing || !!unconfirmed}
            onValueChange={value => { if (value === "sequential" || value === "parallel") setMode(value) }}
            className="flex flex-wrap gap-4 border-t pt-3">
            <Label htmlFor="parallel"><RadioGroupItem value="parallel" id="parallel" />{t("executeModeParallel")}</Label>
            <Label htmlFor="sequential"><RadioGroupItem value="sequential" id="sequential" />{t("executeModeSequential")}</Label>
          </RadioGroup>
        </ListScroll>
        {error && <div role="alert" className="max-h-28 shrink-0 overflow-auto text-sm text-negative [overflow-wrap:anywhere]">
          {unconfirmed && <p className="mb-1 font-medium">{t("startUnconfirmed", { id: unconfirmed })}</p>}
          {error}
        </div>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={executing}>{unconfirmed ? common("close") : t("dialogCancel")}</Button>
          <Button onClick={submit} disabled={locked || !chosen.length || chosen.length !== selected.size}
            aria-busy={executing || undefined} aria-label={executing ? t("executeRunning") : undefined}>
            {executing ? <LoaderCircle className="motion-safe:animate-spin" /> : <Play />}
            {t("executeCount", { count: chosen.length })}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
