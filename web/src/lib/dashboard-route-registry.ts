import { scriptsApi } from "@easyssh/app/lib/api/scripts"
import { logsApi } from "@easyssh/app/lib/api/logs"
import { taskCenterApi } from "@easyssh/app/lib/api/task-center"
import type { ComponentType } from "react"
import type { QueryClient } from "@tanstack/react-query"
import { getSettingsSection } from "@easyssh/app/lib/settings-section-registry"

import {
  auditLogsQueryOptions,
  dashboardOverviewQueryOptions,
  defaultAuditLogListParams,
  defaultOperationRecordListParams,
  operationRecordsQueryOptions,
  scriptsListQueryOptions,
  taskCenterRunsQueryOptions,
} from "@easyssh/app/lib/dashboard-query-options"

type DashboardPageModule = { default: ComponentType }

interface DashboardRouteDefinitionBase {
  url: string
  load: () => Promise<DashboardPageModule>
  namespaces: string[]
  preloadContent?: (url: string) => Promise<unknown>
  loadData?: (queryClient: QueryClient, url: string) => Promise<unknown>
}

type DashboardRouteLocation =
  | { index: true; path?: never }
  | { index?: false; path: string }

export type DashboardRouteDefinition = DashboardRouteDefinitionBase & DashboardRouteLocation

function getSearchParams(url: string) {
  const query = url.split("?", 2)[1]
  return new URLSearchParams(query ?? "")
}

export const dashboardRouteRegistry: readonly DashboardRouteDefinition[] = [
  {
    url: "/dashboard",
    namespaces: ["dashboard"],
    index: true,
    load: () => import("@easyssh/app/pages/dashboard/overview-page"),
    loadData: (queryClient) => queryClient.ensureQueryData({ ...dashboardOverviewQueryOptions(), revalidateIfStale: true }),
  },
  {
    url: "/dashboard/terminal",
    namespaces: ["terminal", "servers", "sftp", "terminalSettings", "sharing"],
    path: "terminal",
    load: () => import("@easyssh/app/pages/dashboard/terminal-page"),
  },
  {
    url: "/dashboard/ssh-keys",
    namespaces: ["accountSettings", "servers"],
    path: "ssh-keys",
    load: () => import("@easyssh/app/pages/dashboard/ssh-keys-page"),
  },
  {
    url: "/dashboard/ai-assistant",
    namespaces: ["aiAssistant"],
    path: "ai-assistant",
    load: () => import("@easyssh/app/pages/dashboard/ai-assistant-page"),
  },
  {
    url: "/dashboard/logs",
    namespaces: ["logsAudit", "activityOverview"],
    path: "logs",
    load: () => import("@easyssh/app/pages/dashboard/logs-page"),
    loadData: (queryClient, url) => {
      const action = getSearchParams(url).get("action") || undefined
      return queryClient.ensureQueryData({ ...auditLogsQueryOptions({
        ...defaultAuditLogListParams,
        category: "audit",
        action,
      }, logsApi), revalidateIfStale: true })
    },
  },
  {
    url: "/dashboard/operation-logs",
    namespaces: ["operationLogs", "activityOverview"],
    path: "operation-logs",
    load: () => import("@easyssh/app/pages/dashboard/operation-logs-page"),
    loadData: (queryClient, url) => {
      const type = getSearchParams(url).get("type")
      const validType = type === "connection" || type === "transfer" || type === "execution"
        ? type
        : undefined
      return queryClient.ensureQueryData({ ...operationRecordsQueryOptions({
        ...defaultOperationRecordListParams,
        category: "activity",
        type: validType ? [validType] : undefined,
      }), revalidateIfStale: true })
    },
  },
  {
    url: "/dashboard/ops-context",
    namespaces: ["automation", "servers"],
    path: "ops-context",
    load: () => import("@easyssh/app/pages/dashboard/ops-context-page"),
  },
  {
    url: "/dashboard/scripts",
    namespaces: ["scripts"],
    path: "scripts",
    load: () => import("@easyssh/app/pages/dashboard/scripts-page"),
    loadData: (queryClient) => queryClient.ensureQueryData({ ...scriptsListQueryOptions(undefined, undefined, scriptsApi), revalidateIfStale: true }),
  },
  {
    url: "/dashboard/tasks",
    namespaces: ["taskCenter"],
    path: "tasks",
    load: () => import("@easyssh/app/pages/dashboard/task-center-page"),
    loadData: (queryClient) => queryClient.ensureQueryData({
      ...taskCenterRunsQueryOptions(undefined, taskCenterApi),
      revalidateIfStale: true,
    }),
  },
  {
    url: "/dashboard/chat-connections",
    namespaces: ["chatConnections", "automation"],
    path: "chat-connections",
    load: () => import("@easyssh/app/pages/dashboard/chat-connections-page"),
  },
  {
    url: "/dashboard/mcp",
    namespaces: ["automation", "sharing", "taskCenter"],
    path: "mcp",
    load: () => import("@easyssh/app/pages/dashboard/mcp-page"),
  },
  {
    url: "/dashboard/settings",
    namespaces: ["settingsMain"],
    path: "settings",
    load: () => import("@easyssh/app/pages/dashboard/settings-page"),
    preloadContent: (url) => getSettingsSection(url)?.preload() ?? Promise.resolve(),
  },
]

const routeByUrl = new Map(
  dashboardRouteRegistry.map((route) => [route.url, route]),
)

export function getDashboardRouteDefinition(url: string) {
  return routeByUrl.get(url.split("?", 1)[0])
}
