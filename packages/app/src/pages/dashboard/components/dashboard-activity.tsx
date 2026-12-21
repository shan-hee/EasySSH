import { useState } from "react"
import { Bot, CalendarClock, FileText, FolderSync, Plug, Sparkles, SquareTerminal, Zap } from "lucide-react"
import { useTranslation } from "react-i18next"
import { ListScroll } from "@/components/ui/scroll-area"
import { RollingNumber } from "@/components/motion/rolling-number"
import { shortTime, type Activity, type DirectoryServer, type Feed, type Schedule } from "./dashboard-data"

export interface ActivityProps {
  activities?: Activity[]
  issues?: { records: Activity[]; total: number }
  schedules?: Schedule[]
  activityFailed?: Partial<Record<Feed, boolean>>
  onOpenSchedules?: () => void
  logsAllowed?: boolean
}

function activityKind(row: Activity) {
  const source = (row.source + " " + row.action).toLowerCase()
  if (/^MCP:\s*/i.test(row.title)) return { Icon: Plug }
  if (/(^|[ _.-])mcp([ _.-]|$)/.test(source)) return { Icon: Plug, label: "MCP" }
  if (/(^|[ _.-])agent([ _.-]|$)/.test(source)) return { Icon: Bot, label: "Agent" }
  if (/(^|[ _.-])ai([ _.-]|$)/.test(source)) return { Icon: Sparkles, label: "AI" }
  if (row.source === "automation") return { Icon: Zap }
  if (row.type === "transfer") return { Icon: FolderSync }
  if (row.type === "audit") return { Icon: FileText }
  return { Icon: SquareTerminal }
}

export function DashboardActivity({
  activities, issues, schedules, activityFailed, onOpenSchedules, logsAllowed, hosts, now, onSelect, onHover, failed,
}: ActivityProps & {
  hosts: Map<string, DirectoryServer>
  now: number
  onSelect: (id: string) => void
  onHover: (id: string | null) => void
  failed: boolean
}) {
  const { t, i18n } = useTranslation("dashboard")
  const { t: log } = useTranslation("operationLogs")
  const [expanded, setExpanded] = useState<string | null>(null)
  const [tab, setTab] = useState<Feed>("recentActivity")
  const tabs: Feed[] = []
  if (activities || logsAllowed) tabs.push("recentActivity")
  if (schedules || onOpenSchedules) tabs.push("upcoming")
  if (issues || logsAllowed) tabs.push("issues")
  const active = tabs.includes(tab) ? tab : tabs[0]
  if (!active) return null

  const entries = active === "upcoming" ? schedules?.map(task => ({
    id: task.id, target: task.server_ids?.length === 1 ? task.server_ids[0] : undefined,
    title: task.task_name, time: task.next_run_at!, Icon: CalendarClock, problem: false,
    detail: task.server_ids?.length === 1 ? hosts.get(task.server_ids[0])?.name :
      task.server_ids?.length ? t("mapServerCount", { count: task.server_ids.length }) : undefined,
    open: onOpenSchedules,
  })) : (active === "issues" ? issues?.records : activities)?.map(row => {
    const { Icon, label } = activityKind(row)
    const resource = row.resources?.length === 1 ? row.resources[0] : undefined
    const target = row.server_id || (resource && !resource.deleted ? resource.server_id : undefined)
    const status = log(`status${row.status.charAt(0).toUpperCase()}${row.status.slice(1)}`)
    const title = row.title || row.action
    const host = row.server_name || resource?.name || (target && hosts.get(target)?.name)
    const source = label ?? (row.source === "automation" ? t("automated") : undefined)
    return {
      id: row.id, target, title: source ? `${source} · ${title}` : title, time: row.created_at, Icon,
      detail: [host !== title && host, status].filter(Boolean).join(" · "),
      problem: ["failure", "timeout", "partial", "warning"].includes(row.status),
      open: undefined,
    }
  })
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label={t(active)}>
      <div className="console-switches mb-1">
        {tabs.map(key => <button key={key} type="button" aria-pressed={active === key}
          title={key === "issues" ? t("issuesWindow") : t(key)} onClick={() => { setTab(key); setExpanded(null); onHover(null) }}>
          {t(key)}
          {key === "issues" && !!issues?.total &&
            <span className="ml-1 text-negative"><RollingNumber value={String(issues.total)} /></span>}
        </button>)}
      </div>
      <ListScroll outside className="min-h-0 flex-1" key={active} onMouseLeave={() => onHover(null)}>
        {!entries?.length && <p role="status" className="console-empty">{!entries ? t((activityFailed?.[active] ?? failed) ? "unavailable" : "loadingActivity") :
          t(active === "upcoming" ? "noUpcoming" : active === "issues" ? "noIssues" : "noActivity")}</p>}
        {entries?.map(({ id, target, title, time, Icon, problem, detail, open }) => {
          const server = target && hosts.has(target) ? target : null
          const when = new Date(time).toLocaleString(i18n.language)
          const expandable = !server && !open
          const showDetails = expandable && expanded === id
          return (
            <button key={id} type="button" className="console-event" title={[title, detail, when].filter(Boolean).join(" · ")}
              aria-expanded={expandable ? showDetails : undefined} onMouseEnter={() => onHover(server)} onMouseLeave={() => onHover(null)}
              onFocus={() => onHover(server)} onBlur={() => onHover(null)}
              onClick={() => {
                if (open) open()
                else if (server) onSelect(server)
                else setExpanded(showDetails ? null : id)
              }}>
              <Icon className={problem ? "text-negative" : "text-muted-foreground"} aria-hidden />
              <span className="min-w-0">
                <span className={showDetails ? "block [overflow-wrap:anywhere]" : "block truncate"}>{title}</span>
                {detail && <span className={`block text-xs text-muted-foreground ${showDetails ? "break-all" : "truncate"}`}>{detail}</span>}
                {showDetails && <span className="block text-xs text-muted-foreground">{when}</span>}
              </span>
              <time hidden={showDetails} className="text-xs text-muted-foreground tabular-nums" dateTime={time}>
                {shortTime(time, i18n.language, now)}
              </time>
            </button>
          )
        })}
      </ListScroll>
    </section>
  )
}
