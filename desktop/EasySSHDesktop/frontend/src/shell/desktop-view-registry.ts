import type { ComponentType } from "react"
import type { WORKBENCH_VIEW } from "@easyssh/app/desktop"
import { preloadNamespaces } from "@easyssh/app/i18n"
import { createPreloadableComponent } from "@easyssh/app/lib/preloadable-component"

function view<Props extends object>(
  titleKey: string,
  load: () => Promise<{ default: ComponentType<Props> }>,
  namespaces: string[],
) {
  const resource = createPreloadableComponent(async () => {
    const [module] = await Promise.all([load(), preloadNamespaces(["common", "desktop", ...namespaces])])
    return module
  })
  return { ...resource, titleKey }
}

export const desktopViews = {
  ai: view("aiAssistantLabel", async () => { const m = await import("./desktop-ai-assistant-view"); return { default: m.DesktopAIAssistantView } }, ["aiAssistant", "accountSettings"]),
  "ops-context": view("opsContextLabel", async () => { const m = await import("./desktop-ops-context-view"); return { default: m.DesktopOpsContextView } }, ["automation", "servers"]),
  scripts: view("scriptLibraryLabel", async () => { const m = await import("./desktop-scripts-view"); return { default: m.DesktopScriptsView } }, ["scripts", "servers"]),
  "ssh-keys": view("keyPairsLabel", async () => { const m = await import("./desktop-ssh-keys-view"); return { default: m.DesktopSSHKeysView } }, ["accountSettings", "servers"]),
  tasks: view("taskManagementLabel", async () => { const m = await import("./desktop-task-center-view"); return { default: m.DesktopTaskCenterView } }, ["taskCenter"]),
  "activity-logs": view("activityLogLabel", async () => { const m = await import("./desktop-activity-logs-view"); return { default: m.DesktopActivityLogsView } }, ["logsAudit"]),
  mcp: view("mcpAccessLabel", async () => { const m = await import("./desktop-mcp-view"); return { default: m.DesktopMCPView } }, ["desktopMcp", "taskCenter", "logsAudit", "servers"]),
  retention: view("dataRetentionLabel", async () => { const m = await import("./desktop-retention-view"); return { default: m.DesktopRetentionView } }, ["settingsRetention"]),
  "backup-restore": view("backupRestoreLabel", async () => { const m = await import("./desktop-backup-restore-view"); return { default: m.DesktopBackupRestoreView } }, ["settingsManagementBackup"]),
  sync: view("syncSettingsLabel", async () => { const m = await import("./desktop-sync-view"); return { default: m.DesktopSyncView } }, ["settingsManagementBackup"]),
}

export type DesktopContentView = keyof typeof desktopViews
export type DesktopView = typeof WORKBENCH_VIEW | DesktopContentView

export function preloadDesktopView(view: DesktopContentView) {
  // A failed speculative load is shown by the content boundary on navigation.
  void desktopViews[view].preload().catch(() => undefined)
}
