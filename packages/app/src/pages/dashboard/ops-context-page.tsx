import { PageHeader } from "@/components/page-header"
import { OpsContextWorkspace } from "@/components/ai-mcp/ops-context-workspace"
import { serversApi, serverGroupsApi } from "@/lib/api/servers"
import { getAIConfig } from "@/lib/api/ai-config"
import { useRuntime } from "@/shell/runtime"
import { hasCapability } from "@/shell/runtime/capabilities"
import { useTranslation } from "react-i18next"

export default function OpsContextPage() {
  const { t } = useTranslation("automation")
  const { runtime } = useRuntime()
  return (
    <>
      <PageHeader title={t("opsContext.title")} />
      <OpsContextWorkspace
        api={{ list: serversApi.list, groups: serverGroupsApi }}
        aiConfig={{ getAIConfig, waitForAuth: true }}
        aiAllowed={hasCapability(runtime, "ai")}
      />
    </>
  )
}
