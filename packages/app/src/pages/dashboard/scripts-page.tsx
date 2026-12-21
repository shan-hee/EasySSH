import ScriptsPage, { type ScriptsPageAdapters } from "@/components/dashboard/scripts/scripts-page"
import { isRouteAllowed } from "@/shell/navigation/route-policy"
import { useRuntime } from "@/shell/runtime/runtime-provider"
import { batchTasksApi, scriptsApi, serversApi } from "@/lib/api"

const adapters: ScriptsPageAdapters = {
  scripts: scriptsApi,
  servers: serversApi,
  batchTasks: batchTasksApi,
}

export default function ScriptsRoutePage() {
  const { runtime } = useRuntime()
  const tasks = "/dashboard/tasks"
  return <ScriptsPage adapters={adapters} executionRedirectPath={runtime && isRouteAllowed(runtime, tasks) ? tasks : null} />
}
