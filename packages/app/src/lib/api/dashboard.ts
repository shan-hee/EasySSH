import { apiFetch } from "@/lib/api-client"
import type { components } from "@/generated/openapi"

export type DashboardOverview = components["schemas"]["DashboardOverview"]
export type OverviewRegionCount = components["schemas"]["DashboardRegionCount"]
export type OverviewRegionServer = components["schemas"]["DashboardRegionServer"]
export type DashboardDeploymentLocation = components["schemas"]["DashboardDeploymentLocation"]

/** 浏览器所在时区；“今日”的活动统计按该时区划分。 */
export function localTimezone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC"
}

/**
 * 获取仪表盘聚合概览：连接统计、区域分布与今日执行数。
 */
async function getOverview(timezone = localTimezone()): Promise<DashboardOverview> {
  return apiFetch<DashboardOverview>(`/dashboard/overview?timezone=${encodeURIComponent(timezone)}`)
}

export type DashboardWorldEntry = readonly [string, string, string, readonly (readonly number[])[]]

/**
 * Dashboard API 客户端
 */
export const dashboardApi = {
  getOverview,
  async getWorldData(): Promise<DashboardWorldEntry[] | null> {
    const data = await apiFetch<DashboardWorldEntry[] | undefined>("/dashboard/world-data", { method: "GET" })
    return Array.isArray(data) && data.length >= 50 ? data : null
  },
  setFavorite(id: string, favorite: boolean) {
    return apiFetch<void>(`/dashboard/favorites/${encodeURIComponent(id)}`, {
      method: "PUT", body: JSON.stringify({ favorite }),
    })
  },
  setDeployment(server_id: string) {
    return apiFetch<void>("/dashboard/deployment", {
      method: "PUT", body: JSON.stringify({ server_id }),
    })
  },
  setDeploymentLocation(input: {
    mode: "auto" | "manual"
    latitude?: number
    longitude?: number
    country_code?: string
  }) {
    return apiFetch<void>("/dashboard/deployment-location", {
      method: "PUT", body: JSON.stringify(input),
    })
  },
}
