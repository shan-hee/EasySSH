import { InstanceBackupPanel, webInstanceBackupAdapter, type InstanceBackupAdapter } from "./instance-backup-panel"

export function BackupRestoreTab({
  adapter,
  showHeader = true,
}: {
  adapter: InstanceBackupAdapter
  /** The settings page already titles the section; standalone hosts keep the panel heading. */
  showHeader?: boolean
}) {
  return (
    <div className={showHeader ? "min-w-0 p-4" : "min-w-0"}>
      <InstanceBackupPanel adapter={adapter} showHeader={showHeader} />
    </div>
  )
}

export function SettingsBackupTab() {
  return <BackupRestoreTab adapter={webInstanceBackupAdapter} showHeader={false} />
}
