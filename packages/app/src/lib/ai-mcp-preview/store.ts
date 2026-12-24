import { useSyncExternalStore } from "react"
import { buildUnifiedDiff } from "./diff"
import type {
  MCPAccessSettings,
  AIMCPPreviewData,
  FileChangeSnapshot,
  OpsContextDoc,
  ScheduledTaskDraft,
  ScriptMetaExtension,
  TaskOverlayMeta,
  TokenFineGrainedPolicy,
} from "./types"

const STORAGE_KEY = "easyssh.ai-mcp-preview.v1"

export const OPS_LIMIT_KIB = { global: 8, group: 16, server: 32 }

export function opsContentBytes(content: string) {
  return new TextEncoder().encode(content).length
}

export function defaultTokenFineGrainedPolicy(): TokenFineGrainedPolicy {
  return {
    environment_policy_enabled: false,
    environment_policy: {
      production: ["monitor.read", "docker.read", "files.list", "files.read", "scripts.execute"],
      staging: ["monitor.read", "docker.read", "docker.manage", "files.list", "files.read", "files.write", "scripts.execute"],
      development: ["monitor.read", "docker.read", "docker.manage", "files.list", "files.read", "files.write", "files.delete", "scripts.execute", "terminal.connect"],
      unclassified: ["monitor.read", "docker.read", "files.list", "files.read"],
    },
    path_scopes: [],
    container_scopes: [],
    context_scopes: {
      server: false,
      group: false,
      global: false,
    },
    notify_on_prod_change: true,
  }
}

export function defaultScriptMetaExtension(scriptId: string): ScriptMetaExtension {
  return {
    script_id: scriptId,
    status: "published",
    description_detail: "",
    params_schema: [],
    timeout_seconds: 120,
    risk_level: "medium",
    idempotent: false,
    applicable_tags: [],
    verification_hint: "",
  }
}

const seedNginxBefore = `upstream easyssh_api {
    server 127.0.0.1:8520;
    keepalive 16;
}

server {
    listen 443 ssl http2;
    server_name ssh.example.com;

    location /api/ {
        proxy_pass http://easyssh_api;
        proxy_read_timeout 30s;
    }
}`

const seedNginxAfter = `upstream easyssh_api {
    server 127.0.0.1:8520;
    keepalive 32;
}

server {
    listen 443 ssl http2;
    server_name ssh.example.com;

    location /api/ {
        proxy_pass http://easyssh_api;
        proxy_read_timeout 60s;
    }
}`

const seedProdContext = `# 业务用途
- EasySSH 生产 Web 网关与 API 节点

# 部署方式
- Docker Compose（/opt/easyssh/docker-compose.yml）

# 项目目录
- /opt/easyssh

# 配置文件
- /etc/nginx/conf.d/easyssh.conf
- /opt/easyssh/.env

# 日志位置
- /var/log/nginx/error.log
- docker logs easyssh-api

# 关联服务器与依赖关系
- PostgreSQL 位于 db-prod-01
- 备份存储位于 backup-01

# 常用运维操作
- 优先执行已发布脚本「安全重载 Nginx」与「滚动更新 API」

# 健康检查
- curl -sf https://ssh.example.com/api/health 应返回 200

# 操作注意事项
- 不要停止整个 Compose 项目，仅允许单独重启 api 服务
- 严禁修改 /etc/shadow 或 ~/.ssh/authorized_keys

# 故障恢复方式
- 使用文件快照恢复 nginx 配置后执行 nginx -t && nginx -s reload`

const seedProdContextProposed = seedProdContext.replace(
  "- /opt/easyssh\n",
  "- /data/easyssh（已于 12-24 迁移自 /opt/easyssh）\n",
)

function createSeedData(): AIMCPPreviewData {
  const now = new Date()
  const minsAgo = (m: number) => new Date(now.getTime() - m * 60_000).toISOString()

  return {
    access: {
      oauth_enabled: true,
      calls_per_minute: 120,
      max_concurrent_tasks: 8,
      max_batch_targets: 50,
    },
    ops_maintenance: {},
    ops_history: [{
      id: "ctx-server-demo-prod",
      scope_type: "server",
      scope_id: "demo-prod-web-01",
      scope_label: "prod-web-01（示例）",
      content_markdown: seedProdContext.split("# 故障恢复方式")[0].trimEnd(),
      version: 3,
      updated_by: "owner",
      updated_at: minsAgo(1440),
    }],
    ops_contexts: [
      {
        id: "ctx-global",
        scope_type: "global",
        scope_id: "demo-global",
        scope_label: "全局运维偏好",
        content_markdown: `# 全局运维约定
- 优先使用只读工具排查，修改配置优先使用 edit_file 并核对 SHA-256
- 变更 Nginx 前必须验证配置语法
- 严禁将密码、密钥、令牌写入运维说明或命令日志`,
        version: 3,
        updated_by: "owner",
        updated_at: minsAgo(180),
      },
      {
        id: "ctx-group-prod",
        scope_type: "group",
        scope_id: "demo-group-production",
        scope_label: "生产集群（分组示例）",
        content_markdown: `# 生产集群规范
- 变更窗口：UTC+8 02:00–05:00，紧急修复须填写详细 reason
- 所有服务通过 Docker Compose 管理，禁止直接 docker rm -f`,
        version: 2,
        updated_by: "owner",
        updated_at: minsAgo(90),
        conflict: {
          remote_version: 3,
          remote_content: `# 生产集群规范
- 变更窗口：UTC+8 02:00–05:00，紧急修复须填写详细 reason
- 所有服务通过 Docker Compose 管理，禁止直接 docker rm -f
- 磁盘告警阈值：85%（由桌面端离线编辑新增）`,
          remote_updated_at: minsAgo(25),
          remote_updated_by: "EasySSH Desktop (MacBook)",
        },
      },
      {
        id: "ctx-server-demo-prod",
        scope_type: "server",
        scope_id: "demo-prod-web-01",
        scope_label: "prod-web-01（示例）",
        content_markdown: seedProdContext,
        version: 4,
        updated_by: "owner",
        updated_at: minsAgo(45),
      },
    ],
    ops_proposals: [
      {
        id: "prop-1",
        scope_type: "server",
        scope_id: "demo-prod-web-01",
        scope_label: "prod-web-01（示例）",
        base_version: 4,
        proposed_content: seedProdContextProposed,
        diff: buildUnifiedDiff(seedProdContext, seedProdContextProposed, "prod-web-01.md"),
        reason: "排查部署目录时确认项目已从 /opt/easyssh 迁移至 /data/easyssh，建议同步更新运维说明。",
        proposed_by: "MCP · Codex",
        status: "pending",
        created_at: minsAgo(12),
      },
    ],
    script_meta: {},
    file_snapshots: [
      {
        id: "snap-nginx-502",
        task_id: "demo-task-nginx",
        server_id: "demo-prod-web-01",
        server_name: "prod-web-01",
        path: "/etc/nginx/conf.d/easyssh.conf",
        operation: "edit_file",
        reason: "修复官网 502 超时：调整 proxy_read_timeout 至 60s 并提升 keepalive",
        actor_label: "MCP · Codex",
        before_content: seedNginxBefore,
        after_content: seedNginxAfter,
        before_sha256: "a1f9c28e4b0199f0d8a3a72a1c4f9b7e2d1e4f00112233445566778899aabbcc",
        after_sha256: "e84b1209c44123de9901ab77445566778899aabbccddeeff0011223344556677",
        current_remote_sha256: "e84b1209c44123de9901ab77445566778899aabbccddeeff0011223344556677",
        current_remote_content: seedNginxAfter,
        created_at: minsAgo(18),
        restored_at: null,
      },
      {
        id: "snap-env-conflict",
        task_id: "demo-task-env",
        server_id: "demo-prod-web-01",
        server_name: "prod-web-01",
        path: "/opt/easyssh/docker-compose.yml",
        operation: "edit_file",
        reason: "调大容器日志单文件上限至 50m",
        actor_label: "MCP · Claude Code",
        before_content: "services:\n  api:\n    logging:\n      options:\n        max-size: \"10m\"\n",
        after_content: "services:\n  api:\n    logging:\n      options:\n        max-size: \"50m\"\n",
        before_sha256: "11223344556677889900aabbccddeeff11223344556677889900aabbccddeeff",
        after_sha256: "99887766554433221100ffeeddccbbaa99887766554433221100ffeeddccbbaa",
        // Simulates someone editing the file after the AI change so conflict flow is testable.
        current_remote_sha256: "554433221100aabbccddeeff99887766554433221100aabbccddeeff99887766",
        current_remote_content: "services:\n  api:\n    logging:\n      options:\n        max-size: \"100m\"\n        max-file: \"5\"\n",
        created_at: minsAgo(65),
        restored_at: null,
      },
    ],
    task_overlays: {},
    paused_operations: {},
    usage_stats: [
      {
        client_label: "Codex (Web MCP)",
        channel: "mcp",
        total_calls: 184,
        success_rate: 96.7,
        mutations: 21,
        desktop_ask_approvals: 0,
        top_failure_code: "FILE_CHANGED",
      },
      {
        client_label: "Claude Code (Desktop MCP)",
        channel: "mcp",
        total_calls: 96,
        success_rate: 94.8,
        mutations: 14,
        desktop_ask_approvals: 9,
        top_failure_code: "PERMISSION_DENIED",
      },
      {
        client_label: "EasySSH 内置 AI",
        channel: "builtin_ai",
        total_calls: 63,
        success_rate: 98.4,
        mutations: 6,
        desktop_ask_approvals: 0,
        top_failure_code: "EXECUTION_TIMEOUT",
      },
      {
        client_label: "飞书运维机器人",
        channel: "chatbot",
        total_calls: 29,
        success_rate: 93.1,
        mutations: 2,
        desktop_ask_approvals: 0,
        top_failure_code: "REMOTE_PERMISSION_DENIED",
      },
    ],
    scheduled_drafts: [],
  }
}

// Only restore known persistent preview fields. Access and profiles are session-only.
function persistentPreview(data: AIMCPPreviewData) {
  const { script_meta, file_snapshots, task_overlays, paused_operations, usage_stats, scheduled_drafts } = data
  return { script_meta, file_snapshots, task_overlays, paused_operations, usage_stats, scheduled_drafts }
}

function loadInitial(): AIMCPPreviewData {
  const seed = createSeedData()
  if (typeof window === "undefined") return seed
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (!raw) return seed
    return { ...seed, ...persistentPreview({ ...seed, ...JSON.parse(raw) }) }
  } catch {
    return seed
  }
}

let state: AIMCPPreviewData = loadInitial()
const listeners = new Set<() => void>()

function persist(next: AIMCPPreviewData) {
  state = next
  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(persistentPreview(next)))
    } catch {
      // Ignore storage quota errors in preview mode.
    }
  }
  listeners.forEach((listener) => listener())
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

function getSnapshot() {
  return state
}

export function useAIMCPPreviewStore(): AIMCPPreviewData {
  return useSyncExternalStore(subscribe, getSnapshot, getSnapshot)
}

export function getAIMCPPreviewSnapshot(): AIMCPPreviewData {
  return state
}

export function previewMCPAccess(access: MCPAccessSettings) {
  state = { ...state, access }
  listeners.forEach((listener) => listener())
}

export function setOpsMaintenance(id: string, automatic: boolean, ai?: boolean) {
  const current = state.ops_maintenance[id]
  persist({
    ...state,
    ops_maintenance: {
      ...state.ops_maintenance,
      [id]: { automatic, ai: automatic && (ai ?? current?.ai ?? false) },
    },
  })
}

export function upsertOpsContext(input: Pick<OpsContextDoc, "scope_type" | "scope_id" | "scope_label" | "content_markdown">,
  baseVersion: number, resolveConflict = false) {
  const { scope_type, scope_id, content_markdown } = input
  const existing = state.ops_contexts.find(doc => doc.scope_type === scope_type && doc.scope_id === scope_id)
  if ((existing?.version ?? 0) !== baseVersion || (existing?.conflict && !resolveConflict)) return false
  if (opsContentBytes(content_markdown) > OPS_LIMIT_KIB[scope_type] * 1024) return false
  if (!existing?.conflict && content_markdown === (existing?.content_markdown ?? "")) return true
  const next: OpsContextDoc = {
    ...input,
    id: existing?.id ?? `ctx-${scope_type}-${scope_id}`,
    version: Math.max(baseVersion, existing?.conflict?.remote_version ?? 0) + 1,
    updated_at: new Date().toISOString(),
    updated_by: "owner",
  }
  const cutoff = Date.now() - 90 * 86400000
  const history = existing ? [{ ...existing, conflict: null }, ...state.ops_history] : state.ops_history
  let count = 0
  persist({
    ...state,
    ops_contexts: [next, ...state.ops_contexts.filter(doc => doc !== existing)],
    ops_history: history.filter(doc =>
      Date.parse(doc.updated_at) >= cutoff && (doc.id !== next.id || ++count <= 30)),
  })
  return true
}

export function reviewOpsContextProposal(proposalId: string, decision: "applied" | "dismissed"): { ok: boolean; conflict?: boolean } {
  const proposal = state.ops_proposals.find((item) => item.id === proposalId)
  if (!proposal || proposal.status !== "pending") return { ok: false }

  if (decision === "applied") {
    const existing = state.ops_contexts.find(
      (doc) => doc.scope_type === proposal.scope_type && doc.scope_id === proposal.scope_id,
    )
    if (existing?.conflict || (existing?.version ?? 0) !== proposal.base_version) {
      return { ok: false, conflict: true }
    }
    const saved = upsertOpsContext({
      scope_type: proposal.scope_type,
      scope_id: proposal.scope_id,
      scope_label: proposal.scope_label,
      content_markdown: proposal.proposed_content,
    }, proposal.base_version)
    if (!saved) return { ok: false }
  }

  persist({
    ...state,
    ops_proposals: state.ops_proposals.map((item) =>
      item.id === proposalId ? { ...item, status: decision } : item,
    ),
  })
  return { ok: true }
}

export function saveScriptMetaExtension(meta: ScriptMetaExtension) {
  persist({
    ...state,
    script_meta: {
      ...state.script_meta,
      [meta.script_id]: meta,
    },
  })
}

export function restoreFileSnapshot(
  snapshotId: string,
  forceNewBaseline = false,
): { ok: boolean; conflict?: boolean; snapshot?: FileChangeSnapshot } {
  const snap = state.file_snapshots.find((item) => item.id === snapshotId)
  if (!snap) return { ok: false }
  const hasConflict = Boolean(
    snap.after_sha256 &&
    snap.current_remote_sha256 &&
    snap.after_sha256 !== snap.current_remote_sha256,
  )
  if (hasConflict && !forceNewBaseline) {
    return { ok: false, conflict: true, snapshot: snap }
  }
  const now = new Date().toISOString()
  const updated: FileChangeSnapshot = {
    ...snap,
    current_remote_sha256: snap.before_sha256,
    current_remote_content: snap.before_content,
    restored_at: now,
  }
  persist({
    ...state,
    file_snapshots: state.file_snapshots.map((item) => (item.id === snapshotId ? updated : item)),
  })
  return { ok: true, snapshot: updated }
}

export function setTaskOverlayMeta(taskId: string, patch: Partial<TaskOverlayMeta>) {
  const existing = state.task_overlays[taskId] ?? { task_id: taskId }
  persist({
    ...state,
    task_overlays: {
      ...state.task_overlays,
      [taskId]: { ...existing, ...patch, task_id: taskId },
    },
  })
}

export function toggleOperationPaused(operationId: string): boolean {
  const next = { ...state.paused_operations }
  if (next[operationId]) {
    delete next[operationId]
    persist({ ...state, paused_operations: next })
    return false
  }
  next[operationId] = new Date().toISOString()
  persist({ ...state, paused_operations: next })
  return true
}

export function addScheduledTaskDraft(input: Omit<ScheduledTaskDraft, "id" | "created_at">) {
  const created: ScheduledTaskDraft = {
    ...input,
    id: `sched-draft-${Date.now()}`,
    created_at: new Date().toISOString(),
  }
  persist({
    ...state,
    scheduled_drafts: [created, ...state.scheduled_drafts],
  })
  return created
}

export function removeScheduledTaskDraft(id: string) {
  persist({
    ...state,
    scheduled_drafts: state.scheduled_drafts.filter((item) => item.id !== id),
  })
}
