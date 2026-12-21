import { useMemo } from "react"
import { useQuery } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { PageHeader } from "@/components/page-header"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { dashboardOverviewQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { localTimezone } from "@/lib/api/dashboard"
import { fetchActivityOverview, operationRecordsApi } from "@/lib/api/operation-records"
import { scheduledTasksApi } from "@/lib/api/scheduled-tasks"
import { serversApi } from "@/lib/api/servers"
import { readCatalog } from "@/lib/paged-catalog"
import { loadAllServers } from "@/lib/server-utils"
import { MAX_TABLE_PAGE_SIZE } from "@/lib/table-pagination"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { DashboardDirectory } from "./components/dashboard-directory"

const refresh = { staleTime: 30_000, refetchInterval: 60_000 }

async function connectedHostIds(signal: AbortSignal) {
  const running = await readCatalog(async page => {
    const result = await operationRecordsApi.list({ type: "connection", status: "running", page, page_size: 100 })
    return { ...result, data: result.records }
  }, signal)
  return running.flatMap(row => row.established_at && !row.finished_at && row.server_id ? [row.server_id] : [])
}

export default function DashboardPage() {
  const { t } = useTranslation("dashboard")
  const { ready, authStatus } = useAuthReady()
  const { runtime } = useRuntime()
  const navigate = useNavigate()
  const canOpen = (path: string) => Boolean(runtime && isRouteAllowed(runtime, path))
  const terminalAllowed = canOpen("/dashboard/terminal")
  const logsAllowed = canOpen("/dashboard/operation-logs")
  const tasksAllowed = canOpen("/dashboard/tasks")
  const timezone = localTimezone()

  const summary = useQuery({
    ...dashboardOverviewQueryOptions(), ...refresh, enabled: ready, refetchOnMount: "always",
  })
  const inventory = useQuery({
    queryKey: queryKeys.scripts.servers,
    queryFn: () => loadAllServers(params => serversApi.list(params)),
    ...refresh, enabled: ready, refetchOnMount: "always",
  })
  const hosts = useMemo(() => (inventory.data ?? []).map(server => ({
    id: server.id, name: server.name, username: server.username, host: server.host, port: server.port,
    os: server.os, countryCode: server.country_code, lastConnected: server.last_connected,
    group: server.group, region: server.country || server.region, jumpServerId: server.jump_server_id,
  })), [inventory.data])

  // The distribution excludes private and unlocated hosts. Stored server.status is historical.
  const locatedOnline = summary.data?.distribution.reduce((n, r) => n + r.servers.filter(s => s.connected).length, 0)
  const needsPresence = !!summary.data && summary.data.stats.connected_servers > (locatedOnline ?? 0)
  const presence = useQuery({
    queryKey: ["dashboard", "presence"],
    queryFn: ({ signal }) => connectedHostIds(signal),
    ...refresh, enabled: ready && logsAllowed && needsPresence, staleTime: 0,
  })

  const schedules = useQuery({
    queryKey: queryKeys.scheduledTasks.administration,
    queryFn: ({ signal }) => readCatalog(page => scheduledTasksApi.list({ page, limit: MAX_TABLE_PAGE_SIZE }), signal),
    ...refresh, enabled: ready && tasksAllowed,
    select: rows => rows.filter(row => row.enabled),
  })
  const recent = useQuery({
    queryKey: ["dashboard", "recent-activity"],
    queryFn: () => operationRecordsApi.list({ page: 1, page_size: 20, sort_by: "created_at", sort_order: "desc" }),
    ...refresh, enabled: ready && logsAllowed,
  })
  const trend = useQuery({
    queryKey: ["dashboard", "executions", timezone],
    queryFn: () => fetchActivityOverview({ range: "today", timezone, type: "execution", page: 1, page_size: 1 }),
    ...refresh, enabled: ready && logsAllowed,
    select: data => data.coverage.unavailable_metrics?.includes("executions") ? [] :
      (data.timeline ?? []).map(bucket => ({
        label: bucket.label.slice(11, 16), started: bucket.started,
        // Empty hours are omitted by the API. Keep the elapsed gaps, including repeated DST hours.
        hour: (Date.parse(bucket.start) - Date.parse(data.start)) / 3_600_000,
      })),
  })
  const issues = useQuery({
    queryKey: ["dashboard", "unresolved", timezone],
    queryFn: () => fetchActivityOverview({ range: "seven_days", history: "unresolved", timezone, page: 1, page_size: 20 }),
    ...refresh, enabled: ready && logsAllowed,
  })

  const queries = [summary, inventory, ...(tasksAllowed ? [schedules] : []),
    ...(logsAllowed ? [recent, trend, issues, ...(needsPresence ? [presence] : [])] : [])]
  const scope = authStatus?.user?.id ? `easyssh.dashboard.${authStatus.user.id}` : undefined
  return (
    <>
      <PageHeader title={t("title")} />
      <DashboardDirectory
        key={scope}
        preferenceKey={scope}
        overview={summary.data}
        inventory={hosts}
        activeIds={needsPresence && logsAllowed ? presence.data : undefined}
        activities={logsAllowed ? recent.data?.records : undefined}
        trend={logsAllowed ? trend.data : undefined}
        issues={logsAllowed ? issues.data : undefined}
        schedules={tasksAllowed ? schedules.data : undefined}
        activityFailed={{
          recentActivity: logsAllowed && recent.isError,
          upcoming: tasksAllowed && schedules.isError,
          issues: logsAllowed && issues.isError,
        }}
        loading={inventory.isPending}
        refreshing={!ready || queries.some(query => query.isFetching)}
        failed={summary.isError || inventory.isError}
        onRefresh={() => queries.forEach(query => void query.refetch({ cancelRefetch: false }))}
        onConnect={terminalAllowed ? id => navigate(`/dashboard/terminal?serverId=${encodeURIComponent(id)}`) : undefined}
        onOpenSftp={terminalAllowed && canOpen("/dashboard/sftp")
          ? id => navigate(`/dashboard/terminal?sftpPicker=1&serverId=${encodeURIComponent(id)}`) : undefined}
        onOpenServers={terminalAllowed ? () => navigate("/dashboard/terminal") : undefined}
        onOpenTasks={tasksAllowed ? () => navigate("/dashboard/tasks") : undefined}
        onOpenSchedules={tasksAllowed ? () => navigate("/dashboard/tasks?tab=schedules") : undefined}
        logsAllowed={logsAllowed}
        inventoryReady={!!inventory.data}
      />
    </>
  )
}
