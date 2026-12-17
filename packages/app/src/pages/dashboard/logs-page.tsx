import { LogPageHeader } from "@/components/logs/log-page-header"
import { useSearchParams } from "react-router-dom"
import { LogsClient } from "@/components/logs/logs-client"
import { logsApi } from "@/lib/api/logs"
import { serversApi } from "@/lib/api/servers"

export default function LogsPage() {
  const [searchParams] = useSearchParams()
  const action = searchParams.get("action") || undefined

  return (
    <>
      <LogPageHeader />
      <LogsClient api={logsApi} servers={serversApi} defaultAction={action} />
    </>
  )
}
