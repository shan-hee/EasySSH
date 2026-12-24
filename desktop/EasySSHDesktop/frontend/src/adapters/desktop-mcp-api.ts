import { Call, Events } from "@wailsio/runtime"

export const DESKTOP_MCP_SERVICE = "github.com/easyssh/easyssh-desktop/internal/app.DesktopMCPService"

export const DESKTOP_MCP_EVENTS = {
  statusChanged: "desktop:mcp:status-changed",
  clientsChanged: "desktop:mcp:clients-changed",
  integrationsChanged: "desktop:mcp:integrations-changed",
  approvalRequested: "desktop:mcp:approval-requested",
  approvalUpdated: "desktop:mcp:approval-updated",
  approvalResolved: "desktop:mcp:approval-resolved",
  focusApprovals: "desktop:mcp:focus-approvals",
} as const

export type MCPClientAppId = "codex" | "claude-code" | "cursor" | "vscode" | "generic"
export type MCPPermissionMode = "read_only" | "ask" | "full_control"
export type MCPServerScopeType = "all" | "servers" | "groups_and_tags"
export type MCPServiceRunState = "stopped" | "starting" | "running" | "error"
export type MCPClientConnectionStatus = "connected" | "idle" | "disabled" | "expired" | "revoked"
export type MCPIntegrationState = "configured" | "needs_update" | "not_configured" | "not_detected"
export type MCPToolCategory = "servers" | "files" | "execution" | "tasks"
export type MCPToolAccessLevel = "read_only" | "write" | "execute"
export type MCPApprovalDecision = "deny" | "allow_once" | "allow_session"
export type MCPApprovalStatus =
  | "pending"
  | "approved_once"
  | "approved_session"
  | "denied"
  | "timed_out"
  | "canceled"
export type MCPApprovalOperationType =
  | "command"
  | "file_write"
  | "file_edit"
  | "file_mkdir"
  | "file_delete"
  | "docker_action"
  | "file_transfer"
  | "script"
  | "task_cancel"
  | "other"

export interface DesktopMCPSettings {
  enabled: boolean
  auto_start_on_agent_call: boolean
  auto_start_minimized_to_tray: boolean
}

export interface DesktopMCPStatus {
  settings: DesktopMCPSettings
  state: MCPServiceRunState
  transport: "stdio"
  executable_path: string
  active_connections: number
  active_clients: number
  pending_approvals: number
  started_at?: string
  error_message?: string
}

export interface DesktopMCPServerScope {
  type: MCPServerScopeType
  server_ids?: string[]
  group_ids?: string[]
  tags?: string[]
}

export interface DesktopMCPClient {
  id: string
  name: string
  client_app?: MCPClientAppId
  enabled: boolean
  revoked: boolean
  revoked_at?: string
  permission_mode: MCPPermissionMode
  scope: DesktopMCPServerScope
  resolved_server_count: number
  expires_at?: string | null
  connection_status: MCPClientConnectionStatus
  active_sessions: number
  last_used_at?: string
  created_at: string
  updated_at: string
  credential_prefix?: string
}

export interface DesktopMCPClientInput {
  name: string
  client_app?: MCPClientAppId
  permission_mode: MCPPermissionMode
  scope: DesktopMCPServerScope
  expires_at?: string | null
}

export interface DesktopMCPClientCreated {
  client: DesktopMCPClient
  credential: string
}

export interface DesktopMCPClientCredential {
  client_id: string
  credential: string
  rotated_at?: string
}

export interface DesktopMCPIntegrationStatus {
  app: MCPClientAppId
  installed: boolean
  status: MCPIntegrationState
  config_path?: string
  supports_one_click: boolean
  bound_client_id?: string
  bound_client_name?: string
  configured_at?: string
  status_detail?: string
}

export interface DesktopMCPConfigPreview {
  app: MCPClientAppId
  client_id: string
  transport: "stdio"
  format: "toml" | "json" | "cli"
  config_path?: string
  executable_path: string
  args: string[]
  env?: Record<string, string>
  snippet: string
  masked_snippet: string
}

export interface DesktopMCPTool {
  name: string
  category: MCPToolCategory
  access_level: MCPToolAccessLevel
  requires_approval_in_ask_mode: boolean
  allowed_in_read_only: boolean
  description?: string
}

export interface DesktopMCPApprovalPayload {
  command?: string
  working_dir?: string
  timeout_seconds?: number
  path?: string
  content?: string
  previous_content?: string
  diff?: string
  bytes?: number
  overwrite?: boolean
  recursive?: boolean
  is_directory?: boolean
  script_id?: string
  script_name?: string
  script_version?: string
  script_content?: string
  script_params?: Record<string, string>
  task_id?: string
  task_title?: string
  container_id?: string
  container_name?: string
  docker_action?: string
  source_path?: string
  target_path?: string
  target_server_name?: string
  raw_arguments?: Record<string, unknown>
}

export interface DesktopMCPApprovalRequest {
  id: string
  client_id: string
  client_name: string
  client_app?: MCPClientAppId
  session_id: string
  server_id?: string
  server_name?: string
  server_target?: string
  tool_name: string
  operation_type: MCPApprovalOperationType
  risk_level: "normal" | "high"
  summary: string
  reason?: string
  supports_session_allow?: boolean
  payload: DesktopMCPApprovalPayload
  status: MCPApprovalStatus
  requested_at: string
  expires_at: string
  resolved_at?: string
  cancel_reason?: string
}

export interface DesktopMCPApprovalDecisionInput {
  request_id: string
  decision: MCPApprovalDecision
}

export interface DesktopMCPFocusApprovalsEvent {
  request_id?: string
}

export const MCP_CLIENT_APPS: MCPClientAppId[] = [
  "codex",
  "claude-code",
  "cursor",
  "vscode",
  "generic",
]

function invokeMCP<T>(method: string, ...args: unknown[]): Promise<T> {
  return Call.ByName(`${DESKTOP_MCP_SERVICE}.${method}`, ...args) as Promise<T>
}

export const desktopMCPApi = {
  getStatus: () => invokeMCP<DesktopMCPStatus>("GetStatus"),
  updateSettings: (settings: DesktopMCPSettings) =>
    invokeMCP<DesktopMCPStatus>("UpdateSettings", settings),
  restartService: () => invokeMCP<DesktopMCPStatus>("RestartService"),

  listClients: () => invokeMCP<DesktopMCPClient[]>("ListClients"),
  createClient: (input: DesktopMCPClientInput) =>
    invokeMCP<DesktopMCPClientCreated>("CreateClient", input),
  updateClient: (id: string, input: DesktopMCPClientInput) =>
    invokeMCP<DesktopMCPClient>("UpdateClient", id, input),
  setClientEnabled: (id: string, enabled: boolean) =>
    invokeMCP<DesktopMCPClient>("SetClientEnabled", id, enabled),
  revealClientCredential: (id: string) =>
    invokeMCP<DesktopMCPClientCredential>("RevealClientCredential", id),
  regenerateClientCredential: (id: string) =>
    invokeMCP<DesktopMCPClientCredential>("RegenerateClientCredential", id),
  revokeClient: (id: string) => invokeMCP<DesktopMCPClient>("RevokeClient", id),
  deleteClient: (id: string) => invokeMCP<void>("DeleteClient", id),

  listIntegrations: () => invokeMCP<DesktopMCPIntegrationStatus[]>("ListIntegrations"),
  getConfigPreview: (app: MCPClientAppId, clientId: string) =>
    invokeMCP<DesktopMCPConfigPreview>("GetConfigPreview", app, clientId),
  configureIntegration: (app: MCPClientAppId, clientId: string) =>
    invokeMCP<DesktopMCPIntegrationStatus>("ConfigureIntegration", app, clientId),

  listTools: () => invokeMCP<DesktopMCPTool[]>("ListTools"),

  listPendingApprovals: () => invokeMCP<DesktopMCPApprovalRequest[]>("ListPendingApprovals"),
  respondApproval: (input: DesktopMCPApprovalDecisionInput) =>
    invokeMCP<DesktopMCPApprovalRequest>("RespondApproval", input),
}

export function subscribeDesktopMCPEvent<T>(
  eventName: (typeof DESKTOP_MCP_EVENTS)[keyof typeof DESKTOP_MCP_EVENTS],
  handler: (payload: T) => void,
): () => void {
  return Events.On(eventName, (event) => {
    handler((event.data ?? {}) as T)
  })
}

export function isClientActive(client: DesktopMCPClient): boolean {
  if (client.revoked || !client.enabled) return false
  if (client.connection_status === "expired" || client.connection_status === "revoked") return false
  if (client.expires_at && Date.parse(client.expires_at) <= Date.now()) return false
  return true
}

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000

export function isClientExpiringSoon(client: DesktopMCPClient): boolean {
  if (!isClientActive(client) || !client.expires_at) return false
  const remaining = Date.parse(client.expires_at) - Date.now()
  return remaining > 0 && remaining <= SEVEN_DAYS_MS
}
