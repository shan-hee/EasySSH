import type { DashboardOverview, OverviewRegionServer } from "@/lib/api/dashboard"
import type { OperationRecordSummary } from "@/lib/api/operation-records"
import type { ScheduledTask } from "@/lib/api/scheduled-tasks"
import { formatRegionName } from "@/lib/region-display"

export type DirectoryServer = Omit<OverviewRegionServer, "name" | "connected"> & {
  name?: string
  os?: string
  countryCode?: string
  group?: string
  region?: string
  lastConnected?: string
  jumpServerId?: string
  connected?: boolean
}

export type Activity = Pick<OperationRecordSummary,
  "id" | "server_id" | "server_name" | "source" | "action" | "type" | "title" | "status" | "created_at" | "resources">
export type Schedule = Pick<ScheduledTask, "id" | "task_name" | "next_run_at" | "server_ids">
export type Trend = { label: string; started: number; hour?: number }[]
export type Feed = "recentActivity" | "upcoming" | "issues"
export type ServerView = "allHosts" | "recentHosts" | "favorites" | "activeHosts"

export function regionCode(server: DirectoryServer) {
  const code = server.countryCode?.trim().toUpperCase()
  if (code === "LAN" || (code && /^[A-Z]{2}$/.test(code))) return code
  const host = server.host.toLowerCase().replace(/^\[|\]$/g, "")
  const privateHost = /^(localhost$|10\.|127\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|::1$|f[cd][\da-f]{2}:|fe[89ab][\da-f]:)/.test(host)
  return privateHost ? "LAN" : "unknown"
}

export function regionName(code: string, fallback: string | undefined, language: string, unknown: string) {
  return code === "unknown" ? unknown : formatRegionName(code, fallback, language)
}

export function directoryIndex(overview: DashboardOverview | undefined, inventory: DirectoryServer[], active?: string[]) {
  const online = new Set(active)
  const hosts = new Map<string, DirectoryServer>(inventory.map(server => [server.id, {
    ...server, connected: server.connected ?? (active ? online.has(server.id) : undefined),
  }]))
  for (const region of overview?.distribution ?? []) {
    for (const server of region.servers) {
      const existing = hosts.get(server.id)
      hosts.set(server.id, {
        ...server, ...existing, connected: server.connected,
        countryCode: region.country_code, region: existing?.region || region.region,
      })
    }
  }
  return hosts
}

// Keep gaps explicit. A missing intermediate is never a direct connection.
export function connectionRoute(target: DirectoryServer, hosts: Map<string, DirectoryServer>, origin?: DirectoryServer) {
  const seen = new Set([target.id])
  const chain: DirectoryServer[] = [target]
  let jump = target.jumpServerId
  while (jump) {
    const next = hosts.get(jump)
    if (!next || seen.has(jump)) break
    chain.push(next)
    seen.add(jump)
    jump = next.jumpServerId
  }
  chain.reverse()
  const route: (DirectoryServer | null)[] = [...chain]
  if (jump) route.unshift(null)
  if (!origin || route[0]?.id !== origin.id) route.unshift(origin ?? null)
  return route
}

export function shortTime(value: string, language: string, now: number) {
  const date = new Date(value)
  if (!Number.isFinite(+date)) return "—"
  const today = new Date(now)
  if (today.toDateString() === date.toDateString()) {
    return date.toLocaleTimeString(language, { hour: "2-digit", minute: "2-digit", hourCycle: "h23" })
  }
  return date.toLocaleDateString(language, {
    month: "short", day: "numeric", year: today.getFullYear() !== date.getFullYear() ? "numeric" : undefined,
  })
}
