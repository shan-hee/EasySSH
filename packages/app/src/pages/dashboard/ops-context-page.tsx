import { useCallback } from "react"
import { useNavigate, useSearchParams } from "react-router-dom"
import { useTranslation } from "react-i18next"
import { PageHeader } from "@/components/page-header"
import { OpsContextWorkspace } from "@/components/ai-mcp/ops-context-workspace"
import { serversApi, serverGroupsApi } from "@/lib/api/servers"
import { getAIConfig } from "@/lib/api/ai-config"
import { subscribeRealtimeEvents } from "@/lib/api/realtime-events"
import { useRuntime } from "@/shell/runtime"

export default function OpsContextPage() {
  const { t } = useTranslation("automation")
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const { runtime } = useRuntime()
  const initialSelection = searchParams.get("target")?.trim() || undefined

  const handleSelectionChange = useCallback((selection: string) => {
    setSearchParams(current => {
      const next = new URLSearchParams(current)
      if (selection && selection !== "global:global") next.set("target", selection)
      else next.delete("target")
      return next
    }, { replace: true })
  }, [setSearchParams])

  const handleAuditWithAI = useCallback((_server: unknown, prompt: string) => {
    navigate("/dashboard/ai-assistant", { state: { taskPrompt: prompt } })
  }, [navigate])

  return (
    <>
      <PageHeader title={t("opsContext.title")} />
      <OpsContextWorkspace
        api={{ list: serversApi.list, groups: serverGroupsApi }}
        aiConfig={{ getAIConfig, waitForAuth: true }}
        subscribeEvents={subscribeRealtimeEvents}
        initialSelection={initialSelection}
        onSelectionChange={handleSelectionChange}
        onAuditWithAI={runtime?.capabilities.ai === false ? undefined : handleAuditWithAI}
      />
    </>
  )
}
