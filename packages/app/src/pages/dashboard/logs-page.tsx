import { LogPageHeader } from "@/components/logs/log-page-header"
import { Navigate, useSearchParams } from "react-router-dom"
import { LogsClient } from "@/components/logs/logs-client"
import { logsApi } from "@/lib/api/logs"
import { serversApi } from "@/lib/api/servers"
import { useRuntime } from "@/shell/runtime/runtime-provider"

export default function LogsPage() {
  const [searchParams] = useSearchParams()
  const { runtime } = useRuntime()
  const action = searchParams.get("action") || undefined

  if (runtime?.capabilities.activity_log) {
    return <Navigate replace to={{ pathname: "/dashboard/operation-logs", search: searchParams.toString() }} />
  }

  return (
    <>
      <LogPageHeader />
      <LogsClient api={logsApi} servers={serversApi} defaultAction={action} />
    </>
  )
}
