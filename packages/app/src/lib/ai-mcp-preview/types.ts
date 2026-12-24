import type { components } from "@/generated/openapi"

export type Action = components["schemas"]["Action"]

export interface MCPAccessSettings {
  oauth_enabled: boolean
  calls_per_minute: number
  max_concurrent_tasks: number
  max_batch_targets: number
}

export type PathScopeMode = "allow" | "deny"

export interface PathScopeRule {
  id: string
  server_id: string // "*" means all selected servers
  path: string
  mode: PathScopeMode
  actions: ("files.list" | "files.read" | "files.write" | "files.delete")[]
}

export type ContainerMatchKind = "name" | "project"
export type ContainerAction = "start" | "stop" | "restart" | "pause" | "unpause" | "remove"

export interface ContainerScopeRule {
  id: string
  server_id: string // "*" means all selected servers
  match: ContainerMatchKind
  pattern: string
  actions: ContainerAction[]
}

export type EnvironmentPolicyMap = {
  production: Action[]
  staging: Action[]
  development: Action[]
  unclassified: Action[]
}

export interface ContextShareScopes {
  server: boolean
  group: boolean
  global: boolean
}

export interface TokenFineGrainedPolicy {
  environment_policy_enabled: boolean
  environment_policy: EnvironmentPolicyMap
  path_scopes: PathScopeRule[]
  container_scopes: ContainerScopeRule[]
  context_scopes: ContextShareScopes
  notify_on_prod_change: boolean
}

export type OpsContextScopeType = "global" | "group" | "server"

export interface OpsContextConflict {
  remote_version: number
  remote_content: string
  remote_updated_at: string
  remote_updated_by: string
}

export interface OpsContextDoc {
  id: string
  scope_type: OpsContextScopeType
  scope_id: string
  scope_label: string
  content_markdown: string
  version: number
  updated_by: string
  updated_at: string
  conflict?: OpsContextConflict | null
}

export interface OpsContextProposal {
  id: string
  scope_type: OpsContextScopeType
  scope_id: string
  scope_label: string
  base_version: number
  proposed_content: string
  diff: string
  reason: string
  proposed_by: string
  status: "pending" | "applied" | "dismissed"
  created_at: string
}

export interface ScriptParamSchemaRule {
  name: string
  type: "string" | "integer" | "boolean" | "enum"
  required: boolean
  default_value?: string
  enum_values?: string[]
  pattern?: string
  example?: string
  description?: string
}

export type ScriptRiskLevel = "low" | "medium" | "high"
export type ScriptLifecycleStatus = "published" | "draft"

export interface ScriptMetaExtension {
  script_id: string
  status: ScriptLifecycleStatus
  description_detail: string
  params_schema: ScriptParamSchemaRule[]
  timeout_seconds: number
  risk_level: ScriptRiskLevel
  idempotent: boolean
  applicable_tags: string[]
  verification_hint: string
  rollback_script_id?: string
  rollback_script_version?: string
}

export interface FileChangeSnapshot {
  id: string
  task_id: string
  server_id: string
  server_name: string
  path: string
  operation: "edit_file" | "write_file" | "delete_file"
  reason: string
  actor_label: string
  before_content: string | null
  after_content: string | null
  before_sha256: string | null
  after_sha256: string | null
  current_remote_sha256: string | null
  current_remote_content: string | null
  created_at: string
  restored_at?: string | null
}

export interface TaskOverlayMeta {
  task_id: string
  operation_id?: string
  client_label?: string
  channel?: "builtin_ai" | "mcp" | "chatbot" | "scheduled" | "manual" | "api"
  reason?: string
  cwd?: string
  snapshot_id?: string
  paused_operation?: boolean
}

export interface ClientUsageStat {
  client_label: string
  channel: "mcp" | "builtin_ai" | "chatbot" | "scheduled"
  total_calls: number
  success_rate: number
  mutations: number
  desktop_ask_approvals: number
  top_failure_code: string
}

export interface ScheduledTaskDraft {
  id: string
  name: string
  prompt: string
  cron: string
  target_scope: string
  mode: "readonly_check" | "script_only"
  script_name?: string
  notify_channel: "inbox" | "feishu" | "telegram"
  notify_only_on_abnormal: boolean
  created_at: string
}

export interface AIMCPPreviewData {
  access: MCPAccessSettings
  ops_contexts: OpsContextDoc[]
  ops_history: OpsContextDoc[]
  ops_maintenance: Record<string, { automatic: boolean; ai: boolean }>
  ops_proposals: OpsContextProposal[]
  script_meta: Record<string, ScriptMetaExtension>
  file_snapshots: FileChangeSnapshot[]
  task_overlays: Record<string, TaskOverlayMeta>
  paused_operations: Record<string, string>
  usage_stats: ClientUsageStat[]
  scheduled_drafts: ScheduledTaskDraft[]
}
