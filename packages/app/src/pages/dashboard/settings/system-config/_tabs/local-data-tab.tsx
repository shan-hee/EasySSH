import { LocalDataPanel, type LocalDataAdapter } from "@/components/settings/local-data-panel"
import { settingsApi } from "@/lib/api/settings"
import { invalidateSyncedWorldData } from "@/pages/dashboard/components/globe-world-data"

const adapter: LocalDataAdapter = {
  load: settingsApi.getLocalData,
  update: settingsApi.updateLocalDataConfig,
  syncOne: settingsApi.syncLocalData,
  syncAll: settingsApi.syncAllLocalData,
  onSynced(ids) {
    if (ids.includes("world_atlas")) {
      invalidateSyncedWorldData()
    }
  },
}

export function LocalDataTab() {
  return <LocalDataPanel adapter={adapter} />
}
