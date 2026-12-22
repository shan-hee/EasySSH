import type { TFunction } from "i18next"
import type { Server } from "@easyssh/app/desktop"
import type {
  DesktopMCPClient,
  DesktopMCPServerScope,
  MCPClientConnectionStatus,
  MCPPermissionMode,
} from "../adapters/desktop-mcp-api"

export interface LocalServerGroupOption {
  id: string
  name: string
  count: number
}

export interface LocalServerTagOption {
  tag: string
  count: number
}

/** Match local servers against an authorization scope. Never includes remote/shared workspaces. */
export function resolveScopedLocalServers(
  servers: Server[],
  scope: DesktopMCPServerScope,
): Server[] {
  if (scope.type === "all") return servers
  if (scope.type === "servers") {
    const allowed = new Set(scope.server_ids ?? [])
    return servers.filter((server) => allowed.has(server.id))
  }
  const groupIds = new Set(scope.group_ids ?? [])
  const tags = new Set(scope.tags ?? [])
  if (groupIds.size === 0 && tags.size === 0) return []
  return servers.filter((server) => {
    const matchGroup = Boolean(server.group_id && groupIds.has(server.group_id))
    const matchTag = Boolean(server.tags?.some((tag) => tags.has(tag)))
    return matchGroup || matchTag
  })
}

export function extractLocalGroupsAndTags(
  servers: Server[],
  groups: Array<{ id: string; name: string }> = [],
): {
  groupOptions: LocalServerGroupOption[]
  tagOptions: LocalServerTagOption[]
} {
  const groupMap = new Map<string, LocalServerGroupOption>()
  for (const group of groups) {
    groupMap.set(group.id, { id: group.id, name: group.name, count: 0 })
  }
  const tagMap = new Map<string, number>()

  for (const server of servers) {
    const groupKey = server.group_id
    if (groupKey) {
      const existing = groupMap.get(groupKey)
      if (existing) {
        existing.count += 1
      } else {
        groupMap.set(groupKey, {
          id: groupKey,
          name: server.group || groupKey,
          count: 1,
        })
      }
    }
    for (const rawTag of server.tags ?? []) {
      const tag = rawTag.trim()
      if (!tag) continue
      tagMap.set(tag, (tagMap.get(tag) ?? 0) + 1)
    }
  }

  return {
    groupOptions: [...groupMap.values()].sort((a, b) => a.name.localeCompare(b.name)),
    tagOptions: [...tagMap.entries()]
      .map(([tag, count]) => ({ tag, count }))
      .sort((a, b) => a.tag.localeCompare(b.tag)),
  }
}

export function formatClientScopeSummary(
  client: DesktopMCPClient,
  t: TFunction,
): string {
  const { scope, resolved_server_count: count } = client
  if (scope.type === "all") {
    return count > 0
      ? t("clients.scopeSummary.all", { count })
      : t("clients.scopeSummary.allUnresolved")
  }
  if (scope.type === "servers") {
    const total = scope.server_ids?.length ?? count
    return total > 0
      ? t("clients.scopeSummary.servers", { count: total })
      : t("clients.scopeSummary.empty")
  }
  const parts: string[] = []
  const groupCount = scope.group_ids?.length ?? 0
  const tagCount = scope.tags?.length ?? 0
  if (groupCount > 0) parts.push(t("clients.scopeSummary.groupCount", { count: groupCount }))
  if (tagCount > 0) parts.push(t("clients.scopeSummary.tagCount", { count: tagCount }))
  if (parts.length === 0) return t("clients.scopeSummary.empty")
  return t("clients.scopeSummary.groupsAndTags", {
    parts: parts.join(" · "),
    count,
  })
}

export function mapClientStatusTone(status: MCPClientConnectionStatus): string {
  switch (status) {
    case "connected":
      return "connected"
    case "idle":
      return "success"
    case "disabled":
      return "inactive"
    case "expired":
      return "warning"
    case "revoked":
      return "failure"
    default:
      return "inactive"
  }
}

export function permissionModeBadgeVariant(
  mode: MCPPermissionMode,
): "secondary" | "warning" | "error" {
  switch (mode) {
    case "read_only":
      return "secondary"
    case "ask":
      return "warning"
    case "full_control":
      return "error"
  }
}

export function formatCountdownSeconds(totalSeconds: number): string {
  const clamped = Math.max(0, Math.floor(totalSeconds))
  const minutes = Math.floor(clamped / 60)
  const seconds = clamped % 60
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`
}
