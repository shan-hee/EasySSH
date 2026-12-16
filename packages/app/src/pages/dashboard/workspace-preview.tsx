import { formatInTimezone } from "@/utils/datetime"
import { DataTable } from "@/components/ui/data-table"
import type { ScheduledTask } from "@/lib/api/scheduled-tasks"
import { createScheduledTaskColumns } from "./automation/schedules/components/scheduled-task-columns"
import { useEffect, useState } from "react"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { MemoryRouter } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { ListChecks, History, Moon, Sun, LayoutDashboard } from "lucide-react"
import { StaticSystemConfigProvider } from "@/contexts/system-config-context"
import { TaskCenterView } from "@/components/task-center/task-center-view"
import type { TaskCenterApi, TaskRun } from "@/components/task-center/task-center-contracts"
import { TooltipProvider } from "@/components/ui/tooltip"
import { Button } from "@/components/ui/button"
import { WorkspaceHeaderHost } from "@/components/page-header"
import type { OperationRecord, operationRecordsApi } from "@/lib/api/operation-records"
import { OperationLogsContent } from "./operation-logs-page"

// Development-only fixtures. No owner router, credentials, terminal or HTTP adapter.
const hosts = ["edge-sg-01", "cache-hk-02", "worker-eu-03"]
const samples = ["Check disk usage", "Rotate staging logs", "Inspect service status", "Archive daily reports"]
const runs = Array.from({ length: 132 }, (_, index): TaskRun => {
  const failed = index % 7 === 0
  const host = hosts[index % hosts.length]
  const start = Date.now() - (index + 1) * 180_000
  const created = new Date(start).toISOString()
  const finished = new Date(start + 1720).toISOString()
  const command = index % 4 === 0 ? "df -h /data /var/cache /srv/archive /srv/reports /mnt/staging /mnt/uploads /mnt/snapshots" : undefined
  return {
    id: "preview-" + index, task_type: command ? "command" : "script", trigger_type: command ? "api" : "scheduled",
    title: command ? "MCP: " + command.slice(0, 68) + "…" : samples[index % samples.length],
    execution_text: command, status: failed ? "failed" : "succeeded", runner: "preview",
    server_name: host, stage: "", progress: 100, total_count: 1, success_count: failed ? 0 : 1,
    failure_count: failed ? 1 : 0, bytes_total: 0, bytes_processed: 0, cancelable: false, retryable: false,
    attempt: 1, max_attempts: 1, created_at: created, updated_at: finished, started_at: created, finished_at: finished,
    error_message: failed ? "No such directory: /mnt/snapshots" : undefined,
    result_json: JSON.stringify([{ ServerName: host, Status: failed ? "failed" : "success",
      ExitCode: failed ? 1 : 0, Duration: 1720, Output: command ? "Filesystem     Size  Used  Avail\n/dev/demo       64G   12G    52G" : "" }]),
  }
})
const unavailable = async (): Promise<never> => { throw new Error("Read-only preview") }
const tasks: TaskCenterApi = {
  async list({ page = 1, page_size = 100, status, keyword, task_type, trigger_type } = {}) {
    const items = runs.filter(run => (!status || status.includes(run.status)) &&
      (!task_type || task_type.includes(run.task_type)) && (!trigger_type || trigger_type.includes(run.trigger_type)) &&
      (!keyword || [run.title, run.server_name].join(" ").toLowerCase().includes(keyword.toLowerCase())))
    return { runs: items.slice((page - 1) * page_size, page * page_size), total: items.length,
      page, page_size, total_pages: Math.ceil(items.length / page_size) }
  },
  async get(id) {
    const run = runs.find(item => item.id === id)
    if (!run) throw new Error("Unknown sample")
    return { run, events: [run.created_at, run.updated_at].map((created_at, index) => ({
      id: index + 1, task_run_id: id, created_at, message: index ? run.status : "queued", level: "info",
    })) }
  },
  statistics: unavailable, cancel: unavailable, retry: unavailable,
}
const records = runs.slice(0, 24).flatMap((run, index): OperationRecord[] => {
  const server = "sample-" + (index % hosts.length)
  const parent: OperationRecord = {
    id: run.id, source_id: run.id, source_table: "task_runs", type: "execution", action: run.task_type,
    category: "activity", title: run.title, resource: "", server_name: "", source: run.trigger_type === "api" ? "MCP" : "Schedule",
    ip: "", username: "", created_at: run.created_at, updated_at: run.updated_at, duration_ms: 1720,
    total_count: 1, success_count: run.success_count, failure_count: run.failure_count, attempt: 1,
    progress: 100, speed_bps: 0, bytes_processed: 0, bytes_total: 0, error_message: run.error_message,
    status: run.failure_count ? "failure" : "success", detail_json: run.result_json,
    resources: [{ server_id: server, name: run.server_name!, deleted: false }],
  }
  return [parent, { ...parent, id: run.id + "-target", server_id: server, server_name: run.server_name!,
    source_table: "task_target_runs", source_id: run.id + ":" + server }]
})
const logs: Pick<typeof operationRecordsApi, "list" | "getById"> = {
  async list({ page = 1, page_size = 100, keyword, status, type, source, start_date, end_date, ip, sort_by, sort_order } = {}) {
    const items = records.filter(row => (!keyword || [row.title, row.action, row.server_name].join(" ").toLowerCase().includes(keyword.toLowerCase())) &&
      (!status || status.includes(row.status)) && (!type || type.includes(row.type)) &&
      (!source || row.source.includes(source)) && (!ip || row.ip.includes(ip)) &&
      (!start_date || row.created_at >= start_date) && (!end_date || row.created_at.slice(0, 10) <= end_date))
    const field = (sort_by ?? "created_at") as keyof OperationRecord
    items.sort((a, b) => String(a[field]).localeCompare(String(b[field]), undefined, { numeric: true }) * (sort_order === "asc" ? 1 : -1))
    return { records: items.slice((page - 1) * page_size, page * page_size), page, page_size,
      total: items.length, total_pages: Math.ceil(items.length / page_size) }
  },
  async getById(id) {
    const record = records.find(row => row.id === id)
    if (!record) throw new Error("Unknown sample")
    return record
  },
}

function SampleSchedules() {
  const { t, i18n } = useTranslation("automationSchedules")
  const [items, setItems] = useState<ScheduledTask[]>(() => samples.slice(1).map((name, index) => ({
    id: "sample-" + index, owner_id: "sample", task_name: name, task_type: "script",
    cron_expression: "0 " + (index + 1) + " * * *", timezone: "UTC", enabled: index !== 1,
    run_count: 12, failure_count: index, description: "", last_status: index === 2 ? "failed" : "success",
    created_at: runs[0].created_at, updated_at: runs[0].updated_at, last_run_at: runs[index].created_at,
    next_run_at: new Date(Date.now() + (index + 1) * 3600000).toISOString(),
  })))
  const columns = createScheduledTaskColumns(t, {
    busy: false,
    onToggle: id => setItems(rows => rows.map(row => row.id === id ? { ...row, enabled: !row.enabled } : row)),
    onDelete: () => {}, onEdit: () => {}, onTrigger: () => {},
    formatDate: value => value ? formatInTimezone(value, { second: undefined }, i18n.language.startsWith("zh") ? "zh-CN" : "en-US", "UTC") : "—",
  }).filter(column => column.id !== "actions")
  return <DataTable compactPage data={items} columns={columns} />
}

export default function WorkspacePreview() {
  const { t, i18n } = useTranslation("nav")
  const { t: dashboard } = useTranslation("dashboard")
  const [client] = useState(() => new QueryClient())
  const [showLogs, setLogs] = useState(window.location.search === "?logs")
  const [selected, select] = useState<string | null>(null)
  const [dark, setDark] = useState(false)
  useEffect(() => {
    const open = (event: Event) => { select((event as CustomEvent<{ id: string }>).detail.id); setLogs(false) }
    window.addEventListener("easyssh:open-task", open)
    return () => window.removeEventListener("easyssh:open-task", open)
  }, [])
  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark)
    return () => document.documentElement.classList.remove("dark")
  }, [dark])
  const zh = i18n.language.startsWith("zh")
  return <MemoryRouter><StaticSystemConfigProvider workspaceReady><QueryClientProvider client={client}><TooltipProvider>
    <main className="flex h-dvh overflow-hidden bg-background text-foreground">
      <nav className="hidden w-[232px] shrink-0 flex-col gap-1 border-r border-divider bg-sidebar p-3 lg:flex">
        <div className="mb-3 px-3 py-2 text-sm font-semibold">{dashboard("reviewTitle")}</div>
        <Button variant="ghost" className="justify-start" asChild><a href="/_preview/console"><LayoutDashboard />{dashboard("title")}</a></Button>
        <Button variant={showLogs ? "ghost" : "secondary"} className="justify-start" onClick={() => setLogs(false)}><ListChecks />{t("tasks")}</Button>
        <Button variant={showLogs ? "secondary" : "ghost"} className="justify-start" onClick={() => setLogs(true)}><History />{t("operationLogs")}</Button>
      </nav>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="px-4 pt-2 text-xs text-muted-foreground lg:hidden">{dashboard("reviewTitle")}</div>
        <WorkspaceHeaderHost showSidebarTrigger={false} fallbackTitle={showLogs ? t("operationLogs") : t("tasks")} actions={<>
          <Button className="lg:hidden" size="sm" variant="ghost" onClick={() => setLogs(!showLogs)}>{showLogs ? t("tasks") : t("operationLogs")}</Button>
          <Button variant="ghost" size="sm" onClick={() => void i18n.changeLanguage(zh ? "en-US" : "zh-CN")}>{zh ? "English" : "中文"}</Button>
          <Button variant="ghost" size="icon-sm" aria-label={zh ? "切换主题" : "Toggle theme"} onClick={() => setDark(!dark)}>{dark ? <Sun/> : <Moon/>}</Button>
        </>}>
          {showLogs ? <div className="scrollbar-custom flex min-h-0 flex-1 flex-col overflow-y-auto [scrollbar-gutter:stable]">
            <OperationLogsContent api={logs} servers={{ list: async () => ({ data: [], total: 0, page: 1, limit: 100 }) }} />
          </div> : <TaskCenterView api={tasks} schedulesContent={<SampleSchedules />} requestedRunID={selected} onClearRequestedRun={() => select(null)} />}
        </WorkspaceHeaderHost>
      </div>
    </main>
  </TooltipProvider></QueryClientProvider></StaticSystemConfigProvider></MemoryRouter>
}
