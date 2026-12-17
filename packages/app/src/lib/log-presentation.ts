import type { OperationRecordSummary } from "@/lib/api/operation-records"
import type { AuditLogSummary } from "@/lib/log-types"

const UUID_REGEX = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const EXACT_UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const OPAQUE_HEX_HASH_REGEX = /^[0-9a-f]{24,64}$/i

const TOOL_ACTION_LABELS_ZH: Record<string, string> = {
  ssh_session: "SSH 会话",
  command: "命令执行",
  script: "脚本执行",
  task_execute: "任务执行",
  batch_download: "批量下载",
  transfer: "文件传输",
  write_file: "写入文件",
  read_file: "读取文件",
  list_files: "浏览目录",
  list_directory: "浏览目录",
  delete_file: "删除文件",
  rename_file: "重命名文件",
  create_directory: "新建目录",
  list_servers: "查询服务器列表",
  get_server: "查看服务器信息",
  get_server_info: "查看服务器信息",
  execute_command: "执行命令",
  run_command: "执行命令",
  execute_script: "执行脚本",
  run_script: "执行脚本",
  list_scripts: "查询脚本列表",
  get_script: "查看脚本",
  list_tasks: "查询任务列表",
  get_task: "查看任务详情",
  cancel_task: "取消任务",
  token_create: "创建访问令牌",
  token_reveal: "查看访问令牌",
  token_rotate: "轮换访问令牌",
  token_revoke: "撤销访问令牌",
  chat_connection_create: "创建 Agent 接入",
  chat_connection_update: "更新 Agent 接入",
  chat_connection_delete: "删除 Agent 接入",
}

const TOOL_ACTION_LABELS_EN: Record<string, string> = {
  ssh_session: "SSH session",
  command: "Command execution",
  script: "Script execution",
  task_execute: "Task execution",
  batch_download: "Batch download",
  transfer: "File transfer",
  write_file: "Write file",
  read_file: "Read file",
  list_files: "List files",
  list_directory: "List directory",
  delete_file: "Delete file",
  rename_file: "Rename file",
  create_directory: "Create directory",
  list_servers: "List servers",
  get_server: "Inspect server",
  get_server_info: "Inspect server",
  execute_command: "Execute command",
  run_command: "Run command",
  execute_script: "Execute script",
  run_script: "Run script",
  list_scripts: "List scripts",
  get_script: "Inspect script",
  list_tasks: "List tasks",
  get_task: "Inspect task",
  cancel_task: "Cancel task",
  token_create: "Create access token",
  token_reveal: "Reveal access token",
  token_rotate: "Rotate access token",
  token_revoke: "Revoke access token",
  chat_connection_create: "Create Agent connection",
  chat_connection_update: "Update Agent connection",
  chat_connection_delete: "Delete Agent connection",
}

const SOURCE_LABELS_ZH: Record<string, string> = {
  manual: "手动操作",
  web: "Web 控制台",
  desktop: "桌面端",
  mcp: "MCP 接入",
  automation: "自动化接口",
  api: "API 调用",
  ai: "AI 助手",
  agent: "Agent 渠道",
  schedule: "计划任务",
  scheduled: "计划任务",
  system: "系统任务",
  share: "访客分享",
}

const SOURCE_LABELS_EN: Record<string, string> = {
  manual: "Manual",
  web: "Web console",
  desktop: "Desktop",
  mcp: "MCP",
  automation: "Automation",
  api: "API",
  ai: "AI assistant",
  agent: "Agent channel",
  schedule: "Scheduled",
  scheduled: "Scheduled",
  system: "System",
  share: "Guest share",
}

export function isChineseLocale(locale?: string): boolean {
  return (locale ?? "zh-CN").toLowerCase().startsWith("zh")
}

export function isOpaqueIdentifier(value?: string | null): boolean {
  const trimmed = value?.trim()
  if (!trimmed) return false
  return EXACT_UUID_REGEX.test(trimmed) || OPAQUE_HEX_HASH_REGEX.test(trimmed)
}

export function formatSourceLabel(source?: string | null, locale?: string): string {
  const trimmed = source?.trim()
  if (!trimmed) return "—"
  const key = trimmed.toLowerCase()
  const dict = isChineseLocale(locale) ? SOURCE_LABELS_ZH : SOURCE_LABELS_EN
  return dict[key] ?? trimmed
}

/**
 * 将后端原始 action / 工具名（含 ai_ 前缀）映射为人类可读的本地化动作名。
 */
export function resolveHumanActionLabel(
  action: string | undefined | null,
  mappedFromI18n: string,
  locale?: string,
): string {
  const raw = action?.trim() ?? ""
  if (!raw) return mappedFromI18n
  if (mappedFromI18n && mappedFromI18n !== raw) {
    return mappedFromI18n
  }

  const dict = isChineseLocale(locale) ? TOOL_ACTION_LABELS_ZH : TOOL_ACTION_LABELS_EN
  const normalized = raw.toLowerCase()
  if (dict[normalized]) return dict[normalized]

  if (normalized.startsWith("ai_")) {
    const stripped = normalized.slice(3)
    const base = dict[stripped] ?? stripped.replace(/_/g, " ")
    return isChineseLocale(locale) ? `AI · ${base}` : `AI · ${base}`
  }

  if (normalized.startsWith("mcp_")) {
    const stripped = normalized.slice(4)
    const base = dict[stripped] ?? stripped.replace(/_/g, " ")
    return `MCP · ${base}`
  }

  return raw
}

/**
 * 优化操作记录主标题：避免英文硬编码 "SSH session" 或裸蛇形工具名覆盖已有的本地化译文。
 */
export function resolveRecordDisplayTitle(
  record: Pick<OperationRecordSummary, "action" | "title">,
  mappedAction: string,
  fallbackOther: string,
  locale?: string,
): string {
  const humanAction = resolveHumanActionLabel(record.action, mappedAction, locale)
  const rawTitle = record.title?.trim() ?? ""
  if (!rawTitle) {
    return humanAction === record.action ? fallbackOther : humanAction
  }

  // 后端硬编码的英文通用标题或裸工具名，优先展示可读本地化名称
  const loweredTitle = rawTitle.toLowerCase()
  const loweredAction = (record.action ?? "").toLowerCase()
  if (
    loweredTitle === "ssh session" ||
    loweredTitle === loweredAction ||
    (loweredAction.startsWith("ai_") && loweredTitle === loweredAction.slice(3))
  ) {
    return humanAction === record.action ? rawTitle : humanAction
  }

  return rawTitle
}

/**
 * 将逗号分隔的服务器 UUID 列表或嵌入在文案中的服务器 UUID 替换为主机名。
 */
export function resolveServerIdsInText(
  text: string | undefined | null,
  serverNameMap: ReadonlyMap<string, string>,
  locale?: string,
): string {
  const raw = text?.trim()
  if (!raw) return ""

  // 纯逗号分隔 UUID 列表
  const parts = raw.split(",").map((part) => part.trim()).filter(Boolean)
  if (parts.length > 0 && parts.every((part) => EXACT_UUID_REGEX.test(part))) {
    const names = parts.map((id) => serverNameMap.get(id)).filter((name): name is string => Boolean(name))
    if (names.length === 1 && parts.length === 1) return names[0]
    if (names.length > 0) {
      if (names.length <= 2 && names.length === parts.length) return names.join("、")
      return isChineseLocale(locale)
        ? `${names[0]} 等 ${parts.length} 台服务器`
        : `${names[0]} + ${parts.length - 1} more`
    }
    return isChineseLocale(locale)
      ? parts.length > 1 ? `${parts.length} 台服务器` : "已移除服务器"
      : parts.length > 1 ? `${parts.length} servers` : "Removed server"
  }

  // 嵌入在通知或描述文本中的 UUID
  return raw.replace(UUID_REGEX, (uuid) => {
    const resolved = serverNameMap.get(uuid)
    if (resolved) return resolved
    return isChineseLocale(locale) ? "目标服务器" : "target server"
  })
}

export function resolveServerNameForRecord(
  serverName: string | undefined | null,
  resource: string | undefined | null,
  serverNameMap: ReadonlyMap<string, string>,
  locale?: string,
): string {
  const explicit = serverName?.trim()
  if (explicit && explicit !== "-") return explicit
  if (!resource) return ""
  const parts = resource.split(",").map((part) => part.trim()).filter(Boolean)
  if (parts.length > 0 && parts.every((part) => EXACT_UUID_REGEX.test(part))) {
    return resolveServerIdsInText(resource, serverNameMap, locale)
  }
  return ""
}

/**
 * 判断资源副标题是否应直接展示，过滤掉与标题/主机名重复或纯内部 UUID/Hash 噪音。
 */
export function formatReadableResourceSubtitle(
  resource: string | undefined | null,
  title: string,
  serverName: string,
  serverNameMap: ReadonlyMap<string, string>,
  locale?: string,
): string | null {
  const raw = resource?.trim()
  if (!raw) return null
  if (OPAQUE_HEX_HASH_REGEX.test(raw)) return null

  const resolved = resolveServerIdsInText(raw, serverNameMap, locale)
  if (!resolved) return null
  if (resolved === title || resolved === serverName) return null
  if (raw === title || raw === serverName) return null
  return resolved
}

/**
 * 合并后端单机任务双写产生的相邻父子记录（task_runs + task_target_runs），
 * 保留父记录的进度/文件数与子记录的主机名，避免单次执行在列表中出现两条重复行。
 */
export function deduplicateOperationRecords(
  records: readonly OperationRecordSummary[],
  serverNameMap: ReadonlyMap<string, string>,
  locale?: string,
): OperationRecordSummary[] {
  if (records.length <= 1) {
    return records.map((record) => enrichOperationRecordServer(record, serverNameMap, locale))
  }

  const parentBySourceId = new Map<string, OperationRecordSummary>()
  for (const record of records) {
    if (record.source_table === "task_runs" && record.source_id && record.total_count <= 1) {
      parentBySourceId.set(record.source_id, record)
    }
  }

  const childServerByParentId = new Map<string, string>()
  const suppressedChildIds = new Set<string>()

  for (const record of records) {
    if (record.source_table !== "task_target_runs" || !record.source_id) continue
    const sep = record.source_id.indexOf(":")
    if (sep <= 0) continue
    const parentSourceId = record.source_id.slice(0, sep)
    const parent = parentBySourceId.get(parentSourceId)
    if (!parent) continue
    if (record.server_name?.trim()) {
      childServerByParentId.set(parentSourceId, record.server_name.trim())
    }
    suppressedChildIds.add(record.id)
  }

  // Fallback: 若列表摘要未返回 source_table/source_id，按同秒 + 同标题 + 同资源 + 单主机特征合并
  if (suppressedChildIds.size === 0) {
    const result: OperationRecordSummary[] = []
    for (let i = 0; i < records.length; i += 1) {
      const current = records[i]
      const next = records[i + 1]
      if (
        next &&
        current.created_at === next.created_at &&
        current.action === next.action &&
        current.title === next.title &&
        current.resource === next.resource &&
        current.total_count === 1 &&
        next.total_count === 0 &&
        !current.server_name?.trim() &&
        Boolean(next.server_name?.trim())
      ) {
        result.push(
          enrichOperationRecordServer(
            { ...current, server_name: next.server_name },
            serverNameMap,
            locale,
          ),
        )
        i += 1
        continue
      }
      result.push(enrichOperationRecordServer(current, serverNameMap, locale))
    }
    return result
  }

  const merged: OperationRecordSummary[] = []
  for (const record of records) {
    if (suppressedChildIds.has(record.id)) continue
    const childServer = record.source_id ? childServerByParentId.get(record.source_id) : undefined
    merged.push(
      enrichOperationRecordServer(
        childServer && !record.server_name?.trim()
          ? { ...record, server_name: childServer }
          : record,
        serverNameMap,
        locale,
      ),
    )
  }
  return merged
}

function enrichOperationRecordServer(
  record: OperationRecordSummary,
  serverNameMap: ReadonlyMap<string, string>,
  locale?: string,
): OperationRecordSummary {
  if (record.server_name?.trim()) return record
  const resolved = resolveServerNameForRecord(record.server_name, record.resource, serverNameMap, locale)
  return resolved ? { ...record, server_name: resolved } : record
}

/**
 * 合并活动日志中同一秒双写的单机父子记录，并回填可读资源/服务器名称。
 */
export function deduplicateAuditLogs(
  logs: readonly AuditLogSummary[],
  serverNameMap?: ReadonlyMap<string, string>,
  locale?: string,
): AuditLogSummary[] {
  if (logs.length <= 1) return [...logs]

  const parentIds = new Set<string>()
  for (const log of logs) {
    if (log.source_table === "task_runs" && log.source_id && (log.total_count ?? 0) <= 1) {
      parentIds.add(log.source_id)
    }
  }

  if (parentIds.size > 0) {
    return logs.filter((log) => {
      if (log.source_table !== "task_target_runs" || !log.source_id) return true
      const sep = log.source_id.indexOf(":")
      if (sep <= 0) return true
      return !parentIds.has(log.source_id.slice(0, sep))
    })
  }

  const resolveKey = (log: AuditLogSummary) => {
    const server = log.server_name?.trim()
    if (server) return server
    const resource = log.resource?.trim() ?? ""
    if (!resource) return ""
    return serverNameMap ? resolveServerIdsInText(resource, serverNameMap, locale) : resource
  }

  const secondBucket = (iso: string) => {
    const ms = Date.parse(iso)
    return Number.isFinite(ms) ? Math.floor(ms / 1000) : iso.slice(0, 19)
  }

  const result: AuditLogSummary[] = []
  for (let i = 0; i < logs.length; i += 1) {
    const current = logs[i]
    const next = logs[i + 1]
    if (next) {
      const sameAction = current.action === next.action
      const sameType = current.type === next.type
      const sameStatus = current.status === next.status
      const t1 = secondBucket(current.created_at)
      const t2 = secondBucket(next.created_at)
      const nearInTime =
        typeof t1 === "number" && typeof t2 === "number" ? Math.abs(t1 - t2) <= 1 : t1 === t2
      const sameTarget = resolveKey(current) === resolveKey(next)
      if (sameAction && sameType && sameStatus && nearInTime && sameTarget && current.type === "execution") {
        // 保留信息更完整的一条（优先含 server_name 或更长 resource）
        const preferred =
          (!current.server_name?.trim() && next.server_name?.trim())
            ? { ...current, server_name: next.server_name }
            : current
        result.push(preferred)
        i += 1
        continue
      }
    }
    result.push(current)
  }
  return result
}

/**
 * 对详情弹窗中的 JSON 载荷自动美化缩进，提升可读性。
 */
export function formatPrettyLogPayload(raw: string | undefined | null): string {
  const value = raw?.trim()
  if (!value || value === "-") return ""
  if ((value.startsWith("{") && value.endsWith("}")) || (value.startsWith("[") && value.endsWith("]"))) {
    try {
      return JSON.stringify(JSON.parse(value), null, 2)
    } catch {
      return value
    }
  }
  return value
}
