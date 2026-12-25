import { PageHeader } from "@/components/page-header"
import { OpsContextWorkspace } from "@/components/ai-mcp/ops-context-workspace"
import { serversApi, serverGroupsApi } from "@/lib/api/servers"
import { getAIConfig } from "@/lib/api/ai-config"
import { useTranslation } from "react-i18next"
import { subscribeRealtimeEvents } from "@/lib/api/realtime-events"

export default function OpsContextPage() {
  const { t } = useTranslation("automation")
  return (
    <>
      <PageHeader title={t("opsContext.title")} />
      <OpsContextWorkspace
        api={{ list: serversApi.list, groups: serverGroupsApi }}
        aiConfig={{ getAIConfig, waitForAuth: true }}
        subscribeEvents={subscribeRealtimeEvents}
      />
    </>
  )
}
