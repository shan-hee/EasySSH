import type { ServerListParams, ServerListResponse } from "@/lib/server-types"
import type {
  OperationRecord,
  OperationRecordListParams,
  OperationRecordListResponse,
  OperationRecordSummary,
} from "@/lib/api/operation-records"

// Keep the sample set deterministic while anchoring it to the current day so the date filter remains useful.
const baseTime = Math.floor(Date.now() / 60_000) * 60_000

type MockRecordSeed = Pick<OperationRecord, "type" | "action" | "status" | "server_id" | "server_name" | "source" | "duration_ms"> & {
  title: string
  resource: string
  progress?: number
  total_count?: number
  success_count?: number
  failure_count?: number
  bytes_total?: number
  bytes_processed?: number
  speed_bps?: number
  error_message?: string
  attempt?: number
  category?: OperationRecord["category"]
  audit?: {
    object_type: string
    object_name: string
    risk: "low" | "medium" | "high"
    scope: string
    reversible: boolean
    before: Record<string, string | number | boolean>
    after: Record<string, string | number | boolean>
  }
}

const servers = [
  { id: "srv-prod", name: "生产集群", host: "10.20.0.12" },
  { id: "srv-edge", name: "边缘节点", host: "10.20.0.31" },
  { id: "srv-stage", name: "预发布环境", host: "10.20.1.18" },
  { id: "srv-backup", name: "备份节点", host: "10.20.2.8" },
] as const

const seeds: MockRecordSeed[] = [
  { type: "execution", action: "command", title: "清理应用缓存", resource: "sudo systemctl restart app", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "manual", duration_ms: 8_400 },
  { type: "transfer", action: "upload", title: "部署包上传", resource: "/opt/releases/app-2.8.1.tar.gz", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "scheduled", duration_ms: 42_800, total_count: 1, success_count: 1, bytes_total: 184_000_000, bytes_processed: 184_000_000, speed_bps: 4_299_000 },
  { type: "connection", action: "connect", title: "SSH 连接", resource: "SSH session", status: "success", server_id: "srv-edge", server_name: "边缘节点", source: "ssh", duration_ms: 1_120 },
  { type: "execution", action: "command", title: "磁盘空间检查", resource: "df -h /var", status: "warning", server_id: "srv-edge", server_name: "边缘节点", source: "manual", duration_ms: 5_600, error_message: "/var 使用率达到 82%，建议安排清理" },
  { type: "transfer", action: "download", title: "日志归档下载", resource: "/var/log/app/*.log", status: "partial", server_id: "srv-prod", server_name: "生产集群", source: "api", duration_ms: 68_900, total_count: 12, success_count: 10, failure_count: 2, bytes_total: 920_000_000, bytes_processed: 760_000_000, progress: 83, error_message: "2 个文件在传输期间被轮转" },
  { type: "audit", action: "server_update", title: "更新服务器配置", resource: "生产集群", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "manual", duration_ms: 820, category: "audit", audit: { object_type: "服务器", object_name: "生产集群", risk: "medium", scope: "单台服务器", reversible: true, before: { port: 22, auth_method: "password" }, after: { port: 2222, auth_method: "key" } } },
  { type: "execution", action: "task_execute", title: "数据库备份", resource: "/usr/local/bin/backup-db", status: "running", server_id: "srv-backup", server_name: "备份节点", source: "scheduled", duration_ms: 96_000, progress: 64, total_count: 1, bytes_total: 2_400_000_000, bytes_processed: 1_540_000_000, speed_bps: 16_000_000 },
  { type: "connection", action: "connect", title: "SSH 连接", resource: "SSH session", status: "failure", server_id: "srv-stage", server_name: "预发布环境", source: "ssh", duration_ms: 12_300, error_message: "连接超时，未能在 10 秒内建立会话", attempt: 3 },
  { type: "execution", action: "command", title: "应用健康检查", resource: "curl /health", status: "success", server_id: "srv-stage", server_name: "预发布环境", source: "api", duration_ms: 2_100 },
  { type: "transfer", action: "upload", title: "配置文件同步", resource: "/etc/app/config.yml", status: "success", server_id: "srv-edge", server_name: "边缘节点", source: "scheduled", duration_ms: 4_500, total_count: 3, success_count: 3, bytes_total: 38_000, bytes_processed: 38_000, speed_bps: 8_400 },
  { type: "audit", action: "security_update", title: "更新账户安全策略", resource: "安全设置", status: "success", server_id: undefined, server_name: "本地工作区", source: "manual", duration_ms: 460, category: "audit", audit: { object_type: "安全策略", object_name: "登录保护", risk: "high", scope: "本地账户", reversible: true, before: { lockout_threshold: 5, session_timeout_minutes: 30 }, after: { lockout_threshold: 8, session_timeout_minutes: 60 } } },
  { type: "execution", action: "command", title: "清理临时文件", resource: "find /tmp -type f -mtime +7 -delete", status: "canceled", server_id: "srv-backup", server_name: "备份节点", source: "manual", duration_ms: 15_200, error_message: "用户在执行过程中取消了操作" },
  { type: "transfer", action: "batch_download", title: "导出诊断包", resource: "/tmp/diagnostics.zip", status: "success", server_id: "srv-stage", server_name: "预发布环境", source: "mcp", duration_ms: 21_600, total_count: 8, success_count: 8, bytes_total: 64_000_000, bytes_processed: 64_000_000, speed_bps: 2_960_000 },
  { type: "execution", action: "monitoring_query", title: "监控指标查询", resource: "cpu · memory · disk", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "api", duration_ms: 1_840 },
  { type: "connection", action: "connect", title: "SSH 连接", resource: "SSH session", status: "timeout", server_id: "srv-edge", server_name: "边缘节点", source: "ssh", duration_ms: 30_000, error_message: "连接超时", attempt: 2 },
  { type: "execution", action: "command", title: "服务状态检查", resource: "systemctl status nginx", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "manual", duration_ms: 3_200 },
  { type: "audit", action: "server_test", title: "测试服务器连接", resource: "预发布环境", status: "failure", server_id: "srv-stage", server_name: "预发布环境", source: "manual", duration_ms: 10_100, category: "audit", error_message: "认证失败，请检查凭据", audit: { object_type: "服务器连接", object_name: "预发布环境", risk: "medium", scope: "单台服务器", reversible: false, before: { status: "unknown" }, after: { status: "authentication_failed" } } },
  { type: "transfer", action: "upload", title: "静态资源发布", resource: "/var/www/assets", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "scheduled", duration_ms: 37_500, total_count: 46, success_count: 46, bytes_total: 310_000_000, bytes_processed: 310_000_000, speed_bps: 8_260_000 },
  { type: "execution", action: "command", title: "查看系统版本", resource: "uname -a", status: "success", server_id: "srv-backup", server_name: "备份节点", source: "ssh", duration_ms: 980 },
  { type: "execution", action: "task_execute", title: "数据库备份", resource: "/usr/local/bin/backup-db", status: "failure", server_id: "srv-backup", server_name: "备份节点", source: "scheduled", duration_ms: 74_200, error_message: "备份目标空间不足", attempt: 2, total_count: 1, failure_count: 1, bytes_total: 2_400_000_000, bytes_processed: 420_000_000, progress: 18 },
  { type: "audit", action: "profile_update", title: "更新个人设置", resource: "个人偏好", status: "success", server_id: undefined, server_name: "本地工作区", source: "manual", duration_ms: 230, category: "audit", audit: { object_type: "个人偏好", object_name: "显示设置", risk: "low", scope: "当前账户", reversible: true, before: { theme: "system", density: "standard" }, after: { theme: "dark", density: "compact" } } },
  { type: "execution", action: "command", title: "重载反向代理", resource: "sudo nginx -s reload", status: "success", server_id: "srv-prod", server_name: "生产集群", source: "api", duration_ms: 2_700 },
  { type: "transfer", action: "download", title: "下载配置快照", resource: "/etc/app/config.yml", status: "success", server_id: "srv-edge", server_name: "边缘节点", source: "manual", duration_ms: 3_800, total_count: 1, success_count: 1, bytes_total: 72_000, bytes_processed: 72_000, speed_bps: 18_900 },
  { type: "execution", action: "command", title: "检查证书有效期", resource: "openssl x509 -checkend 2592000", status: "warning", server_id: "srv-prod", server_name: "生产集群", source: "scheduled", duration_ms: 4_900, error_message: "证书将在 21 天后到期" },
  { type: "connection", action: "disconnect", title: "SSH 会话结束", resource: "SSH session", status: "success", server_id: "srv-edge", server_name: "边缘节点", source: "ssh", duration_ms: 310 },
  { type: "audit", action: "server_reorder", title: "调整服务器排序", resource: "服务器列表", status: "success", server_id: undefined, server_name: "本地工作区", source: "manual", duration_ms: 190, category: "audit", audit: { object_type: "服务器列表", object_name: "默认排序", risk: "low", scope: "本地工作区", reversible: true, before: { order: "生产集群, 边缘节点, 预发布环境" }, after: { order: "预发布环境, 生产集群, 边缘节点" } } },
]

function createRecord(seed: MockRecordSeed, index: number): OperationRecord {
  const created = new Date(baseTime - index * 43 * 60_000).toISOString()
  const progress = seed.progress ?? (seed.status === "success" || seed.status === "failure" || seed.status === "warning" || seed.status === "canceled" || seed.status === "timeout" ? 100 : 0)
  const total = seed.total_count ?? 0
  const success = seed.success_count ?? (total && seed.status === "success" ? total : 0)
  const failure = seed.failure_count ?? (seed.status === "failure" ? Math.max(1, total) : 0)
  return {
    id: `mock-log-${String(index + 1).padStart(3, "0")}`,
    username: "local-user",
    type: seed.type,
    category: seed.category ?? "activity",
    action: seed.action,
    status: seed.status,
    server_id: seed.server_id,
    server_name: seed.server_name,
    title: seed.title,
    resource: seed.resource,
    source: seed.source,
    ip: seed.server_id ? `10.20.${index % 3}.${12 + (index % 40)}` : "127.0.0.1",
    started_at: new Date(baseTime - index * 43 * 60_000 - seed.duration_ms).toISOString(),
    finished_at: seed.status === "running" || seed.status === "pending" ? undefined : created,
    duration_ms: seed.duration_ms,
    progress,
    total_count: total,
    success_count: success,
    failure_count: failure,
    bytes_total: seed.bytes_total ?? 0,
    bytes_processed: seed.bytes_processed ?? 0,
    speed_bps: seed.speed_bps ?? 0,
    error_message: seed.error_message,
    detail_json: JSON.stringify(seed.audit
      ? { simulated: true, kind: "audit", action: seed.action, ...seed.audit }
      : { simulated: true, kind: "operation", action: seed.action, resource: seed.resource }, null, 2),
    source_table: seed.type === "audit" ? "audit_logs" : "operation_records",
    source_id: `mock-source-${index + 1}`,
    created_at: created,
    updated_at: created,
    attempt: seed.attempt ?? 1,
    work_id: seed.status === "running" ? "mock-work-backup" : undefined,
  }
}

export const mockOperationRecords = seeds.map(createRecord)

function includes(value: string | undefined, query: string) {
  return (value ?? "").toLocaleLowerCase().includes(query)
}

function matches(record: OperationRecordSummary, params: OperationRecordListParams) {
  const query = params.keyword?.trim().toLocaleLowerCase()
  if (query && ![record.action, record.title, record.resource, record.server_name, record.source, record.ip, record.error_message].some(value => includes(value, query))) return false
  const values = <T extends string>(value: T, filter: T | T[] | undefined) => !filter || (Array.isArray(filter) ? filter.includes(value) : filter === value)
  if (!values(record.type, params.type)) return false
  if (!values(record.category, params.category)) return false
  if (!values(record.status, params.status)) return false
  if (params.server_id && record.server_id !== params.server_id) return false
  if (params.source && !includes(record.source, params.source.toLocaleLowerCase())) return false
  if (params.ip && !includes(record.ip, params.ip.toLocaleLowerCase())) return false
  if (params.start_date && record.created_at.slice(0, 10) < params.start_date) return false
  if (params.end_date && record.created_at.slice(0, 10) > params.end_date) return false
  return true
}

function compare(a: OperationRecordSummary, b: OperationRecordSummary, field: string) {
  const left = a[field as keyof OperationRecordSummary]
  const right = b[field as keyof OperationRecordSummary]
  if (typeof left === "number" && typeof right === "number") return left - right
  return String(left ?? "").localeCompare(String(right ?? ""))
}

export const mockOperationRecordsApi = {
  async list(params: OperationRecordListParams = {}): Promise<OperationRecordListResponse> {
    const filtered = mockOperationRecords.filter(record => matches(record, params))
    const sortBy = params.sort_by ?? "created_at"
    const direction = params.sort_order === "asc" ? 1 : -1
    const sorted = [...filtered].sort((a, b) => compare(a, b, sortBy) * direction)
    const page = Math.max(1, params.page ?? 1)
    const pageSize = Math.max(1, params.page_size ?? 20)
    const start = (page - 1) * pageSize
    return { records: sorted.slice(start, start + pageSize), total: sorted.length, page, page_size: pageSize, total_pages: Math.max(1, Math.ceil(sorted.length / pageSize)) }
  },
  async getById(id: string): Promise<OperationRecord> {
    const record = mockOperationRecords.find(item => item.id === id)
    if (!record) throw new Error("Mock operation record not found")
    return record
  },
}

export const mockServersApi = {
  async list(params: ServerListParams = {}): Promise<ServerListResponse> {
    const page = Math.max(1, params.page ?? 1)
    const limit = Math.max(1, params.limit ?? 100)
    const data = servers.map(server => ({
      ...server,
      port: 22,
      username: "ops",
      auth_method: "key" as const,
      status: "online" as const,
      created_at: new Date(baseTime).toISOString(),
      updated_at: new Date(baseTime).toISOString(),
    }))
    return { data: data.slice((page - 1) * limit, page * limit), total: data.length, page, limit, total_pages: Math.ceil(data.length / limit) }
  },
}

export function filterMockOperationRecords(params: OperationRecordListParams = {}) {
  return mockOperationRecords.filter(record => matches(record, params))
}
