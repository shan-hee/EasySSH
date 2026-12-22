import { toast } from "sonner"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useTranslation } from "react-i18next"
import { useNavigate } from "react-router-dom"

import { PageHeader } from "@/components/page-header"
import { useAuthReady } from "@/hooks/use-auth-ready"
import { dashboardOverviewQueryOptions } from "@/lib/dashboard-query-options"
import { queryKeys } from "@/lib/query-keys"
import { dashboardApi, localTimezone, type DashboardOverview, type DashboardDeploymentLocation } from "@/lib/api/dashboard"
import { fetchActivityOverview, operationRecordsApi } from "@/lib/api/operation-records"
import { scheduledTasksApi } from "@/lib/api/scheduled-tasks"
import { readCatalog } from "@/lib/paged-catalog"
import { MAX_TABLE_PAGE_SIZE } from "@/lib/table-pagination"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { DashboardDirectory } from "./components/dashboard-directory"

const refresh = { staleTime: 30_000, refetchInterval: 60_000 }

type Preference = { id: string; favorite: boolean } | { deployment: string } | { deploymentLocation: {
  mode: "auto" | "manual"
  latitude?: number
  longitude?: number
  country_code?: string
} }

export default function DashboardPage() {
  const { t } = useTranslation("dashboard")
  const { ready } = useAuthReady()
  const client = useQueryClient()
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
  const preference = useMutation({
    mutationFn: (change: Preference) => "deployment" in change
      ? dashboardApi.setDeployment(change.deployment)
      : "deploymentLocation" in change
        ? dashboardApi.setDeploymentLocation(change.deploymentLocation)
        : dashboardApi.setFavorite(change.id, change.favorite),
    onSuccess: async (_, change) => {
      await client.cancelQueries({ queryKey: queryKeys.dashboard.overview })
      client.setQueryData<DashboardOverview>(queryKeys.dashboard.overview, current => {
        if (!current) return current
        if ("deployment" in change) return { ...current, deployment_server_id: change.deployment || undefined }
        if ("deploymentLocation" in change) return {
          ...current,
          deployment_location: change.deploymentLocation.mode === "auto"
            ? { mode: "auto" as const } as DashboardDeploymentLocation
            : {
              ...(current.deployment_location ?? { mode: "manual" as const }),
              ...change.deploymentLocation,
            } as DashboardDeploymentLocation,
        }
        return { ...current, distribution: current.distribution.map(region => ({
          ...region, servers: region.servers.map(server => server.id === change.id
            ? { ...server, favorite: change.favorite } : server),
        })) }
      })
    },
    onError: () => {
      toast.error(t("preferenceFailed"))
      void summary.refetch()
    },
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

  const queries = [summary, ...(tasksAllowed ? [schedules] : []), ...(logsAllowed ? [recent, trend, issues] : [])]
  return (
    <>
      <PageHeader title={t("title")} />
      <DashboardDirectory
        overview={summary.data}
        saving={preference.isPending}
        onFavorite={(id, favorite) => preference.mutate({ id, favorite })}
        activities={logsAllowed ? recent.data?.records : undefined}
        trend={logsAllowed ? trend.data : undefined}
        issues={logsAllowed ? issues.data : undefined}
        schedules={tasksAllowed ? schedules.data : undefined}
        activityFailed={{
          recentActivity: logsAllowed && recent.isError,
          upcoming: tasksAllowed && schedules.isError,
          issues: logsAllowed && issues.isError,
        }}
        loading={summary.isPending}
        refreshing={!ready || queries.some(query => query.isFetching)}
        failed={summary.isError}
        onRefresh={() => queries.forEach(query => void query.refetch({ cancelRefetch: false }))}
        onConnect={terminalAllowed ? id => navigate(`/dashboard/terminal?serverId=${encodeURIComponent(id)}`) : undefined}
        onOpenSftp={terminalAllowed && canOpen("/dashboard/sftp")
          ? id => navigate(`/dashboard/terminal?sftpPicker=1&serverId=${encodeURIComponent(id)}`) : undefined}
        onOpenServers={terminalAllowed ? () => navigate("/dashboard/terminal") : undefined}
        onOpenTasks={tasksAllowed ? () => navigate("/dashboard/tasks") : undefined}
        onOpenSchedules={tasksAllowed ? () => navigate("/dashboard/tasks?tab=schedules") : undefined}
        logsAllowed={logsAllowed}
        onDeploymentLocation={location => preference.mutate({ deploymentLocation: location })}
      />
    </>
  )
}
