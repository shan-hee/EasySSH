import type { components } from "@/generated/openapi"
import type { OptionalServerConnectionInfo, ServerConnectionInfo } from "./types"
import type { AuthMethod } from "@/lib/server-types"
import type { SystemInfoApi } from "@/lib/system-info"
import type { ListScriptsParams, ListScriptsResponse } from "@/lib/script-types"
import type {
  BatchDeleteResponse,
  DirectTransferOptions,
  DirectoryListResponse,
  DiskUsageResponse,
  FileInfo,
  SftpDeletePathsResult,
  SftpFileItem,
} from "@/lib/sftp-types"
import type { FileTransferSftpApi } from "./transfer-manager-controller"
import type { UploadFolder } from "@/lib/folder-upload"
import type {
  StreamTicketOptions,
  TerminalConnectionPhase,
  TerminalWebSocketConstructor,
  TerminalWebSocketUrlResolver,
} from "./terminal-types"

export type SshWorkspaceLayout = "web" | "desktop" | "embedded"

export interface SshWorkspaceCapabilities {
  allowedActions?: import("@/generated/openapi").components["schemas"]["Action"][]
  terminal?: boolean
  sftp?: boolean
  transfers?: boolean
  fullscreen?: boolean
  crossSessionDrag?: boolean
  ai?: boolean
  monitor?: boolean
  docker?: boolean
  activityLog?: boolean
}

export interface WorkspaceSessionSeed extends ServerConnectionInfo {
  initialPath?: string
}


export interface WorkspaceTerminalSession extends OptionalServerConnectionInfo {
  id: string
  authMethod?: WorkspaceAuthMethod
  shouldConnect: boolean
  connectionPhase: TerminalConnectionPhase
  status: "connected" | "disconnected" | "reconnecting"
  lastActivity: number
  group?: string
  tags?: string[]
  pinned?: boolean
  type?: "config" | "terminal" | "sftp" | "vnc" | "rdp"
}
export interface SftpWorkspaceSession extends ServerConnectionInfo {
  id: string
  authMethod?: WorkspaceAuthMethod
  currentPath: string
  pathBackStack?: string[]
  pathForwardStack?: string[]
  files: SftpFileItem[]
  isConnected: boolean
  isLoading?: boolean
  label: string
  color?: string
}

export type WorkspaceTransferStatus =
  | "pending"
  | "uploading"
  | "downloading"
  | "transferring"
  | "completed"
  | "failed"
  | "cancelled"
  | "unknown"

export interface WorkspaceTransferTask {
  taskRunId?: string
  filesCompleted?: number
  filesTotal?: number
  bytesCompleted?: number
  resultPath?: string
  id: string
  fileName: string
  /** 涉及的服务器：上传、下载为所在服务器，服务器间传输为源和目标。 */
  serverIds: string[]
  /** 远端位置：上传为目标文件，下载为源路径，服务器间传输为目标目录。 */
  remotePath?: string
  /** 失败后可按原参数重新发起；页面刷新后恢复的任务没有原始输入，不可重试。 */
  retryable?: boolean
  fileSize: string
  fileSizeBytes: number
  progress: number
  status: WorkspaceTransferStatus
  type: "upload" | "download" | "transfer"
  speed?: string
  timeRemaining?: string
  error?: string
  startTime?: number
  bytesTransferred?: number
  stage?: "http" | "sftp" | "stream"
  sourceServer?: string
  targetServer?: string
}

export interface WorkspaceSessionSnapshot {
  terminalSessions: WorkspaceTerminalSession[]
  sftpSessions: SftpWorkspaceSession[]
  transferTasks: WorkspaceTransferTask[]
  activeSessionId?: string | null
}

export interface WorkspaceNotifierActionOptions {
  description?: string
  actionLabel: string
  onAction: () => void
}

export interface SshWorkspaceNotifier {
  success: (message: string) => unknown
  error: (message: string) => unknown
  action?: (message: string, options: WorkspaceNotifierActionOptions) => unknown
  promise: <T>(
    promise: Promise<T>,
    messages: {
      loading: string
      success: string | ((data: T) => string)
      error: string | ((error: unknown) => string)
    },
  ) => unknown
}

export interface SshWorkspaceI18n {
  t: (namespace: string, key: string, params?: Record<string, string | number>) => string
  locale?: string
  timezone?: string
}

export type WorkspaceAuthMethod = AuthMethod

export interface WorkspaceTerminalCredentialSaveRequest {
  serverId: string
  authMethod: WorkspaceAuthMethod
  secret: string
  password?: string
  privateKey?: string
  privateKeyPassphrase?: string
}

export interface WorkspaceSftpCredentialRequest extends WorkspaceTerminalCredentialSaveRequest {
  privateKeyPassphrase?: string
}

export type WorkspaceSftpAuthPromptItem = components["schemas"]["TerminalAuthPromptItem"]

export type WorkspaceSftpAuthPrompt = components["schemas"]["TerminalAuthPrompt"]

export type WorkspaceSftpHostKeyPrompt = components["schemas"]["TerminalHostKeyPrompt"]

export interface WorkspaceSftpAuthResponsePayload {
  answers?: string[]
  authMethod?: WorkspaceAuthMethod
  password?: string
  privateKey?: string
  privateKeyPassphrase?: string
}

export type WorkspaceSftpAuthPromptResponder = (
  response: string[] | WorkspaceSftpAuthResponsePayload,
  cancelled?: boolean,
  authMethod?: WorkspaceAuthMethod,
) => void

export type WorkspaceSftpHostKeyResponder = (
  accepted: boolean,
  fingerprint?: string,
) => void

export interface WorkspaceMonitorMetrics {
  systemInfo: {
    os: string
    hostname: string
    cpuModel: string
    arch: string
    loadAvg: string
    uptimeSeconds: number
    cpuCores: number
  }
  cpu: {
    usagePercent: number
    coreCount: number
    iowaitPercent: number
    stealPercent: number
    coreUsagePercent: number[]
  }
  memory: {
    ramUsedBytes: number
    ramTotalBytes: number
    ramCacheBytes: number
    swapUsedBytes: number
    swapTotalBytes: number
  }
  network: {
    bytesRecvPerSec: number
    bytesSentPerSec: number
    defaultInterface: string
    interfaces: Array<{
      name: string
      bytesRecvPerSec: number
      bytesSentPerSec: number
    }>
  }
  disks: Array<{
    mountPoint: string
    usedBytes: number
    totalBytes: number
    device: string
    fsType: string
    inodesUsed: number
    inodesTotal: number
  }>
  diskTotalPercent: number
  sshLatencyMs: number
  timestamp: number
  docker?: {
    containersRunning: number
    containersTotal: number
    dockerInstalled: boolean
  }
}

export interface WorkspaceMonitorCollectOptions {
  intervalSeconds?: number
}

export interface WorkspaceMonitorWebSocketAuthTicketRequest {
  type: "ws_monitor"
  server_id: string
}

export type WorkspaceMonitorWebSocketAuthTicketProvider = (
  request: WorkspaceMonitorWebSocketAuthTicketRequest,
) => Promise<string>

export interface WorkspaceMonitorWebSocketUrlRequest {
  serverId: string
  interval: number
  ticket: string
}

export type WorkspaceMonitorWebSocketUrlResolver = (
  request: WorkspaceMonitorWebSocketUrlRequest,
) => string | Promise<string>

export interface WorkspaceMonitorApi {
  collectMetrics?: (
    serverId: string,
    options?: WorkspaceMonitorCollectOptions,
  ) => Promise<WorkspaceMonitorMetrics>
  createAuthTicket?: WorkspaceMonitorWebSocketAuthTicketProvider
  createWebSocketUrl?: WorkspaceMonitorWebSocketUrlResolver
  WebSocketCtor?: TerminalWebSocketConstructor
}

export type WorkspaceDockerContainerState = "running" | "paused" | "exited" | "created" | "restarting" | "dead"

export interface WorkspaceDockerPort {
  ip?: string
  privatePort: number
  publicPort?: number
  type: "tcp" | "udp"
}

export interface WorkspaceDockerMount {
  type: string
  source: string
  destination: string
  mode: string
  rw: boolean
}

export interface WorkspaceDockerContainer {
  id: string
  names: string[]
  image: string
  imageId: string
  command: string
  created: number
  status: string
  state: WorkspaceDockerContainerState
  ports: WorkspaceDockerPort[]
  labels: Record<string, string>
  mounts: WorkspaceDockerMount[]
}

export interface WorkspaceDockerContainerStats {
  containerId: string
  name: string
  cpuPercent: number
  memoryUsage: number
  memoryLimit: number
  memoryPercent: number
  networkIn: number
  networkOut: number
  blockRead: number
  blockWrite: number
  pids: number
}

export interface WorkspaceDockerImage {
  id: string
  repository: string
  tag: string
  created: number
  size: number
  virtualSize: number
}

export interface WorkspaceDockerSystemInfo {
  containersRunning: number
  containersPaused: number
  containersStopped: number
  containersTotal: number
  imagesCount: number
  dockerVersion: string
  serverVersion: string
  storageDriver: string
  totalMemory: number
  cpus: number
}

export interface WorkspaceDockerContainersResponse {
  data: WorkspaceDockerContainer[]
  total: number
}

export interface WorkspaceDockerImagesResponse {
  data: WorkspaceDockerImage[]
  total: number
}

export interface WorkspaceDockerContainerLogsResponse {
  data: string
  container_id: string
  lines: number
}

export interface WorkspaceDockerResourcesResponse {
  stats: WorkspaceDockerContainerStats[]
  systemInfo: WorkspaceDockerSystemInfo | null
  dockerInstalled: boolean
  statsTruncated?: boolean
  statsLimit?: number
  runningStatsTotal?: number
  error?: string
}

export interface WorkspaceDockerImageUpdateCheckResponse {
  hasUpdate: boolean
  imageName: string
  containerName: string
  updateCommand: string
  error?: string
}

export interface WorkspaceDockerApi {
  listContainers: (serverId: string, all?: boolean) => Promise<WorkspaceDockerContainersResponse>
  getContainerStats: (serverId: string) => Promise<WorkspaceDockerContainerStats[]>
  getContainerStat: (serverId: string, containerId: string) => Promise<WorkspaceDockerContainerStats>
  getContainerLogs: (
    serverId: string,
    containerId: string,
    tail?: number,
    encoding?: string,
  ) => Promise<WorkspaceDockerContainerLogsResponse>
  startContainer: (serverId: string, containerId: string) => Promise<void>
  stopContainer: (serverId: string, containerId: string) => Promise<void>
  restartContainer: (serverId: string, containerId: string) => Promise<void>
  pauseContainer: (serverId: string, containerId: string) => Promise<void>
  unpauseContainer: (serverId: string, containerId: string) => Promise<void>
  removeContainer: (serverId: string, containerId: string, force?: boolean) => Promise<void>
  listImages: (serverId: string) => Promise<WorkspaceDockerImagesResponse>
  getSystemInfo: (serverId: string) => Promise<WorkspaceDockerSystemInfo>
  getResources: (serverId: string) => Promise<WorkspaceDockerResourcesResponse>
  checkImageUpdate: (serverId: string, containerId: string) => Promise<WorkspaceDockerImageUpdateCheckResponse>
}

export type RemoteDesktopSocketFactory = (connectionId: string, mode: "vnc" | "rdp") => WebSocket

export interface WorkspaceOpsContextItem {
  id: string
  scope_type: "global" | "group" | "server"
  scope_id: string
  content_markdown: string
  version: number
  updated_at: string
}

export interface WorkspaceOpsContextApi {
  getForServer: (serverId: string) => Promise<{ items: WorkspaceOpsContextItem[] }>
  openManager?: (serverId: string) => void
}

export interface SshWorkspaceApiClient {
  remoteDesktopSocket?: RemoteDesktopSocketFactory
  systemInfo?: SystemInfoApi
  opsContext?: WorkspaceOpsContextApi
  scripts?: {
    list: (params?: ListScriptsParams) => Promise<ListScriptsResponse>
  }
  sftp: Partial<FileTransferSftpApi> & {
    listDirectory: (serverId: string, path?: string, signal?: AbortSignal) => Promise<DirectoryListResponse>
    authenticate?: (
      serverId: string,
      authMethod: WorkspaceAuthMethod,
      secret: string,
      privateKeyPassphrase?: string,
      options?: {
        password?: string
        privateKey?: string
      },
    ) => Promise<unknown>
    preAuthenticate?: (
      serverId: string,
      credential: {
        authMethod?: WorkspaceAuthMethod
        password?: string
        privateKey?: string
        secret?: string
        privateKeyPassphrase?: string
      },
      onAuthPrompt: (
        prompt: WorkspaceSftpAuthPrompt,
        respond: WorkspaceSftpAuthPromptResponder,
      ) => void,
      onHostKeyPrompt?: (
        prompt: WorkspaceSftpHostKeyPrompt,
        respond: WorkspaceSftpHostKeyResponder,
      ) => void,
    ) => Promise<unknown>
    getFileInfo?: (serverId: string, path: string) => Promise<FileInfo>
    getDiskUsage?: (serverId: string, path?: string) => Promise<DiskUsageResponse>
    delete?: (serverId: string, path: string) => Promise<FileInfo>
    deletePaths?: (serverId: string, paths: string[]) => Promise<SftpDeletePathsResult>
    rename?: (serverId: string, oldPath: string, newPath: string) => Promise<FileInfo>
    createDirectory?: (serverId: string, path: string) => Promise<FileInfo>
    readFile?: (serverId: string, path: string) => Promise<string>
    writeFile?: (serverId: string, path: string, content: string, createOnly: boolean) => Promise<FileInfo>
    chmod?: (serverId: string, path: string, mode: string) => Promise<unknown>
    batchDelete?: (serverId: string, paths: string[]) => Promise<BatchDeleteResponse>
  }
  terminal?: {
    createWebSocketUrl?: TerminalWebSocketUrlResolver
    WebSocketCtor?: TerminalWebSocketConstructor
    saveVerifiedCredential?: (request: WorkspaceTerminalCredentialSaveRequest) => Promise<unknown>
  }
  monitor?: WorkspaceMonitorApi
  docker?: WorkspaceDockerApi
}

export interface SshWorkspaceThemeAdapter {
  mode?: "light" | "dark" | "system"
  terminalTheme?: "default" | "dark" | "light" | "solarized" | "dracula"
}

export interface SshWorkspaceSettingsAdapter {
  sftp?: {
    downloadExcludePatterns?: string[]
  }
}

export interface SshWorkspacePreferenceAdapter {
  getString: (key: string) => string | null | undefined
  setString: (key: string, value: string) => void | Promise<void>
  removeString?: (key: string) => void | Promise<void>
}

export interface SshWorkspaceServerPicker {
  open: () => Promise<WorkspaceSessionSeed | null>
}

export type WorkspaceSessionListUpdater<TSession> =
  | TSession[]
  | ((sessions: TSession[]) => TSession[])

export interface SshWorkspaceTerminalSessionController {
  getSessions: () => WorkspaceTerminalSession[]
  getActiveSessionId: () => string | null
  setSessions: (updater: WorkspaceSessionListUpdater<WorkspaceTerminalSession>) => void
  addSession: (session: WorkspaceTerminalSession) => void
  updateSession: (sessionId: string, update: Partial<WorkspaceTerminalSession>) => void
  activateSession: (sessionId: string | null) => void
  closeSession: (sessionId: string) => void
  reset: () => void
}

export interface SshWorkspaceSftpSessionController {
  getSessions: () => SftpWorkspaceSession[]
  getActiveSessionId: () => string | null
  setSessions: (updater: WorkspaceSessionListUpdater<SftpWorkspaceSession>) => void
  addSession: (session: SftpWorkspaceSession) => void
  updateSession: (sessionId: string, update: Partial<SftpWorkspaceSession>) => void
  activateSession: (sessionId: string | null) => void
  closeSession: (sessionId: string) => void
  setFullscreenSession?: (sessionId: string | null) => void
  reset: () => void
}

export interface SshWorkspaceSessionController {
  terminal?: SshWorkspaceTerminalSessionController
  sftp?: SshWorkspaceSftpSessionController
  resetAll?: () => void
}

export type SshWorkspaceAuthTicketProvider = (
  scope: string,
  payload?: Record<string, unknown>,
  options?: StreamTicketOptions,
) => Promise<string>

export type WorkspaceTransferHistoryStatus = "pending" | "transferring" | "completed" | "failed" | "partial" | "canceled" | "timeout" | "warning" | "unknown"
export type WorkspaceTransferHistoryType = "upload" | "download" | "transfer"

export interface WorkspaceTransferHistoryItem {
  id: string
  serverId: string
  sessionId?: string
  transferType: WorkspaceTransferHistoryType
  sourcePath: string
  destPath: string
  fileName: string
  fileSizeBytes: number
  status: WorkspaceTransferHistoryStatus
  progress: number
  bytesTransferred: number
  startedAt?: string
  completedAt?: string
  durationSeconds?: number
  speedBytesPerSecond?: number
  errorMessage?: string
  createdAt: string
  updatedAt: string
}

export interface WorkspaceTransferHistoryListParams {
  page?: number
  limit?: number
  status?: WorkspaceTransferHistoryStatus
  transferType?: WorkspaceTransferHistoryType
  serverId?: string
}

export interface WorkspaceTransferHistoryListResult {
  items: WorkspaceTransferHistoryItem[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface WorkspaceTransferHistoryStatistics {
  totalTransfers: number
  completedTransfers: number
  failedTransfers: number
  totalBytesUploaded: number
  totalBytesDownloaded: number
  byType: Record<string, number>
  byStatus: Record<string, number>
}

export interface SshWorkspaceTransferHistoryAdapter {
  list: (params?: WorkspaceTransferHistoryListParams) => Promise<WorkspaceTransferHistoryListResult>
  getById?: (id: string) => Promise<WorkspaceTransferHistoryItem>
  getStatistics?: () => Promise<WorkspaceTransferHistoryStatistics>
  delete?: (id: string) => Promise<unknown>
}

export type WorkspaceActivityLogStatus =
  | "pending"
  | "running"
  | "success"
  | "failure"
  | "partial"
  | "canceled"
  | "timeout"
  | "warning"
  | "unknown"

export interface WorkspaceActivityLogItem {
  id: string
  action: string
  resource: string
  status: WorkspaceActivityLogStatus
  serverId?: string
  durationMs?: number
  detail?: string
  createdAt: string
}

export interface WorkspaceActivityLogListParams {
  page?: number
  limit?: number
  action?: string
  serverId?: string
  status?: WorkspaceActivityLogStatus
  startDate?: string
  endDate?: string
}

export interface WorkspaceActivityLogListResult {
  items: WorkspaceActivityLogItem[]
  total: number
  page: number
  pageSize: number
  totalPages: number
}

export interface WorkspaceActivityLogStatistics {
  total: number
  successCount: number
  failureCount: number
  byAction: Record<string, number>
}

export interface WorkspaceActivityLogRecordInput {
  action: string
  resource: string
  status: WorkspaceActivityLogStatus
  serverId?: string
  durationMs?: number
  detail?: string
}

export interface SshWorkspaceActivityLogAdapter {
  list: (params?: WorkspaceActivityLogListParams) => Promise<WorkspaceActivityLogListResult>
  getById?: (id: string) => Promise<WorkspaceActivityLogItem>
  getStatistics?: (params?: Pick<WorkspaceActivityLogListParams, "startDate" | "endDate">) => Promise<WorkspaceActivityLogStatistics>
  record?: (input: WorkspaceActivityLogRecordInput) => Promise<unknown>
  clear?: (before?: string) => Promise<unknown>
}

export interface SshWorkspaceTransferManager {
  tasks: WorkspaceTransferTask[]
  downloadFile?: (serverId: string, remotePath: string, fileName?: string) => Promise<void> | void
  batchDownload?: (
    serverId: string,
    remotePaths: string[],
    excludePatterns?: string[],
  ) => Promise<void>
  uploadFile?: (
    serverId: string,
    remotePath: string,
    file: File,
    onProgress?: (loaded: number, total: number) => void,
  ) => Promise<void>
  uploadFolder?: (serverId: string, remotePath: string, folder: UploadFolder, merge: boolean) => Promise<void>
  directTransfer?: (
    sourceServerId: string,
    sourcePath: string,
    targetServerId: string,
    targetPath: string,
    sourceServerName: string,
    targetServerName: string,
    fileName: string,
    options?: DirectTransferOptions,
  ) => Promise<void>
  updateTask?: (taskId: string, update: Partial<WorkspaceTransferTask>) => void
  removeTask?: (taskId: string) => void
  retryTask?: (taskId: string) => Promise<void>
  clearAll?: () => void
  cancelTask?: (taskId: string) => void
  history?: SshWorkspaceTransferHistoryAdapter
}

export interface SshWorkspaceSessionStoreAdapter {
  getSnapshot: () => WorkspaceSessionSnapshot
  subscribe?: (listener: (snapshot: WorkspaceSessionSnapshot) => void) => () => void
}

export interface SshWorkspaceTaskTrackerAdapter {
  api: Pick<import("@/components/task-center/task-center-contracts").TaskCenterApi, "get" | "cancel">
  subscribeEvents?: import("@/components/task-center/task-center-contracts").SubscribeRealtimeEvents | null
}

export interface SshWorkspaceAdapters {
  apiClient: SshWorkspaceApiClient
  authTicketProvider?: SshWorkspaceAuthTicketProvider
  i18n: SshWorkspaceI18n
  notifier: SshWorkspaceNotifier
  theme?: SshWorkspaceThemeAdapter
  settings?: SshWorkspaceSettingsAdapter
  preferences?: SshWorkspacePreferenceAdapter
  serverPicker?: SshWorkspaceServerPicker
  transferManager?: SshWorkspaceTransferManager
  taskTracker?: SshWorkspaceTaskTrackerAdapter
  activityLog?: SshWorkspaceActivityLogAdapter
  sessionStore?: SshWorkspaceSessionStoreAdapter
  sessionController?: SshWorkspaceSessionController
}

export interface SshWorkspaceProps {
  adapters: SshWorkspaceAdapters
  capabilities: SshWorkspaceCapabilities
  initialSessions?: WorkspaceSessionSeed[]
  layout?: SshWorkspaceLayout
  onSessionChange?: (snapshot: WorkspaceSessionSnapshot) => void
}
