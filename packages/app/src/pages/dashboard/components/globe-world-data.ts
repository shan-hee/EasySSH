import { dashboardApi, type DashboardWorldEntry } from "@/lib/api/dashboard"
import builtInWorldData from "@/pages/dashboard/components/dashboard-world-data"

export type WorldEntry = DashboardWorldEntry

let activeWorldData: readonly WorldEntry[] = builtInWorldData as readonly WorldEntry[]
let syncedWorldDataPromise: Promise<readonly WorldEntry[] | null> | null = null
let worldDataVersion = 0

export function getActiveWorldData(): readonly WorldEntry[] {
  return activeWorldData
}

export function getWorldDataVersion(): number {
  return worldDataVersion
}

export function loadSyncedWorldData(): Promise<readonly WorldEntry[] | null> {
  if (!syncedWorldDataPromise) {
    syncedWorldDataPromise = dashboardApi
      .getWorldData()
      .then(data => {
        if (data) {
          activeWorldData = data
          worldDataVersion += 1
        }
        return data
      })
      .catch(() => null)
  }
  return syncedWorldDataPromise
}

/** Clears cached synced world-atlas data so the globe reloads after a manual sync. */
export function invalidateSyncedWorldData() {
  syncedWorldDataPromise = null
  activeWorldData = builtInWorldData as readonly WorldEntry[]
  worldDataVersion += 1
}
