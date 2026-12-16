import { readCatalog } from "@/lib/paged-catalog"
import type { Server, ServerListParams, ServerListResponse } from "@/lib/server-types"

/** 选择器需要完整列表；按服务端每页最多 100 条的限制读取。 */
export async function loadAllServers(
  list: (params: ServerListParams) => Promise<ServerListResponse>,
): Promise<Server[]> {
  return readCatalog(page => list({ page, limit: 100 }))
}

/** Brackets disambiguate a bare IPv6 host from its port. */
export function formatHostPort(host: string, port: number) {
  return `${host.includes(":") && !host.startsWith("[") ? `[${host}]` : host}:${port}`
}

/** The visible label and address are distinct only when the label adds identity. */
export function getServerIdentity(server: Pick<Server, "host" | "port" | "username"> & { name?: string }) {
  const endpoint = formatHostPort(server.host, server.port)
  const address = server.username ? `${server.username}@${endpoint}` : endpoint
  const name = server.name?.trim()
  const distinct = name && name !== address &&
    name.toLowerCase() !== server.host.toLowerCase() &&
    name.toLowerCase() !== endpoint.toLowerCase()
  return { label: distinct && name ? name : address, address, hasDistinctName: Boolean(distinct) }
}

/**
 * 获取服务器显示名称
 * 如果 name 为空，返回 username@host:port 格式
 */
export function getServerDisplayName(server: Server): string {
  if (server.name && server.name.trim()) {
    return server.name
  }
  return `${server.username}@${formatHostPort(server.host, server.port)}`
}

/**
 * 获取服务器简短显示名称
 * 如果 name 为空，返回 host
 */
export function getServerShortName(server: Server): string {
  if (server.name && server.name.trim()) {
    return server.name
  }
  return server.host
}
