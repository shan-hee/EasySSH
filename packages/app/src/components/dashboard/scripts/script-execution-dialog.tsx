import { ListScroll } from "@/components/ui/scroll-area"
import { useMemo, useState } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"
import { FileCode2, LoaderCircle, Play, Server as ServerIcon } from "lucide-react"
import { toast } from "sonner"

import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Dialog, DialogContent } from "@/components/ui/dialog"
import {
  FORM_DIALOG_CONTENT_CLASS,
  FormDialogFooter,
  FormDialogHeader,
  FormDialogTabContent,
  FormDialogTabList,
  FormDialogTabs,
  FormDialogTabTrigger,
} from "@/components/ui/form-dialog"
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
  const [activeTab, setActiveTab] = useState("targets")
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
  const lineCount = script.content ? script.content.split("\n").length : 0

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

  const targetsChanged = chosen.length !== selected.size
  const footerStatus = error ? (
    <div>
      {unconfirmed && <p className="mb-0.5 font-medium">{t("startUnconfirmed", { id: unconfirmed })}</p>}
      <span>{error}</span>
    </div>
  ) : targetsChanged ? (
    t("targetsChanged")
  ) : (
    t("executeSelectedSummary", { selected: chosen.length, online: eligible.length })
  )

  return (
    <Dialog open onOpenChange={open => { if (!open && !executing) onClose() }}>
      <DialogContent
        dismissOnEscape={!executing}
        showCloseButton={!executing}
        className={`${FORM_DIALOG_CONTENT_CLASS} h-[min(38rem,calc(100dvh-2rem))] sm:max-w-xl`}
      >
        <FormDialogHeader
          icon={<Play className="size-4" />}
          title={t("executeDialogTitle")}
          showDescription
          description={script.name}
        />

        <FormDialogTabs value={activeTab} onValueChange={setActiveTab}>
          <FormDialogTabList ariaLabel={t("executeDialogTitle")}>
            <FormDialogTabTrigger
              value="targets"
              icon={<ServerIcon className="size-3.5" />}
              status={targetsChanged ? "error" : chosen.length > 0 ? "complete" : "none"}
              badge={chosen.length > 0 ? chosen.length : undefined}
              disabled={executing}
            >
              {t("executeTabTargets")}
            </FormDialogTabTrigger>
            <FormDialogTabTrigger
              value="script"
              icon={<FileCode2 className="size-3.5" />}
              badge={t("lines", { count: lineCount })}
              disabled={executing}
            >
              {t("executeTabScript")}
            </FormDialogTabTrigger>
          </FormDialogTabList>

          <FormDialogTabContent value="targets">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Label htmlFor="execution-target" className="text-xs font-medium">{t("executeSelectServers")}</Label>
              {selected.size > 0 && (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-xs"
                  disabled={executing || !!unconfirmed}
                  onClick={() => setSelected(new Set())}
                >
                  {t("clearSelection")}
                </Button>
              )}
            </div>

            <div className="flex items-center gap-2">
              <Input
                type="search"
                id="execution-target"
                className="h-9 min-w-0 flex-1 bg-background"
                placeholder={t("executeSearchPlaceholder")}
                value={search}
                onChange={event => setSearch(event.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                className="h-9 shrink-0"
                disabled={locked || !visible.length}
                onClick={() => toggle(visible.map(server => server.id), !allVisible)}
              >
                {t(allVisible ? "executeUnselectAll" : "executeSelectAll")}
              </Button>
            </div>

            <ListScroll className="max-h-60 min-h-16 rounded-md border border-divider" contentClassName="divide-y divide-divider">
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
                  <label key={server.id} className="flex min-h-11 items-center gap-3 px-3 py-2 text-sm has-[[data-state=checked]]:bg-surface-selected has-[:enabled]:cursor-pointer has-[:enabled]:hover:bg-surface-hover">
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

            <div className="space-y-2 border-t border-divider pt-4">
              <span className="text-xs font-medium text-foreground">{t("executeMode")}</span>
              <RadioGroup
                value={mode}
                aria-label={t("executeMode")}
                disabled={executing || !!unconfirmed}
                onValueChange={value => { if (value === "sequential" || value === "parallel") setMode(value) }}
                className="flex flex-wrap gap-4"
              >
                <Label htmlFor="parallel" className="cursor-pointer"><RadioGroupItem value="parallel" id="parallel" />{t("executeModeParallel")}</Label>
                <Label htmlFor="sequential" className="cursor-pointer"><RadioGroupItem value="sequential" id="sequential" />{t("executeModeSequential")}</Label>
              </RadioGroup>
            </div>
          </FormDialogTabContent>

          <FormDialogTabContent value="script">
            <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{t("reviewScript")}</span>
              <span className="tabular-nums">
                <code className="font-mono">{script.language || "bash"}</code> · {t("lines", { count: lineCount })}
              </span>
            </div>
            <pre tabIndex={0} className="max-h-96 overflow-auto rounded-md border border-divider bg-muted/40 p-3.5 font-mono text-xs leading-5">
              {script.content}
            </pre>
          </FormDialogTabContent>
        </FormDialogTabs>

        <FormDialogFooter
          status={footerStatus}
          statusTone={error || targetsChanged ? "negative" : "muted"}
          statusRole={error || targetsChanged ? "alert" : "status"}
        >
          <Button variant="outline" size="sm" onClick={onClose} disabled={executing}>
            {unconfirmed ? common("close") : t("dialogCancel")}
          </Button>
          <Button
            size="sm"
            onClick={submit}
            disabled={locked || !chosen.length || targetsChanged}
            aria-busy={executing || undefined}
            aria-label={executing ? t("executeRunning") : undefined}
          >
            {executing ? <LoaderCircle className="size-3.5 motion-safe:animate-spin" /> : <Play className="size-3.5" />}
            {t("executeCount", { count: chosen.length })}
          </Button>
        </FormDialogFooter>
      </DialogContent>
    </Dialog>
  )
}
