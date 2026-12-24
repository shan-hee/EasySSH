import { useTranslation } from "react-i18next"
import { BarChart3 } from "lucide-react"
import { Badge } from "@/components/ui/badge"
import { RollingNumber } from "@/components/motion/rolling-number"
import { useAIMCPPreviewStore } from "@/lib/ai-mcp-preview"

export function MCPUsagePanel() {
  const { t } = useTranslation("automation")
  const store = useAIMCPPreviewStore()
  const totalCalls = store.usage_stats.reduce((sum, item) => sum + item.total_calls, 0)
  const totalMutations = store.usage_stats.reduce((sum, item) => sum + item.mutations, 0)
  const successfulCalls = store.usage_stats.reduce((sum, item) => sum + item.total_calls * item.success_rate / 100, 0)
  const avgSuccess = totalCalls ? Number((successfulCalls / totalCalls * 100).toFixed(1)) : 0

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <BarChart3 className="size-4 text-muted-foreground" />
        <h3 className="text-sm font-medium text-foreground">{t("usage.usageTitle")}</h3>
        <Badge variant="secondary">{t("opsContext.preview")}</Badge>
      </div>

      <div className="grid gap-3 sm:grid-cols-3">
        <div className="rounded-lg border border-divider bg-card p-3.5">
          <div className="text-xs text-muted-foreground">{t("usage.totalCalls")}</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            <RollingNumber value={totalCalls} />
          </div>
        </div>
        <div className="rounded-lg border border-divider bg-card p-3.5">
          <div className="text-xs text-muted-foreground">{t("usage.avgSuccessRate")}</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-positive">
            <RollingNumber value={avgSuccess} />%
          </div>
        </div>
        <div className="rounded-lg border border-divider bg-card p-3.5">
          <div className="text-xs text-muted-foreground">{t("usage.totalMutations")}</div>
          <div className="mt-1 font-mono text-xl font-semibold tabular-nums text-foreground">
            <RollingNumber value={totalMutations} />
          </div>
        </div>
      </div>

      <div className="overflow-x-auto rounded-lg border border-divider">
        <table className="w-full text-left text-xs">
          <thead className="border-b border-divider bg-muted/40 text-muted-foreground">
            <tr>
              <th className="px-3.5 py-2.5 font-medium">{t("usage.colClient")}</th>
              <th className="px-3.5 py-2.5 text-right font-medium">{t("usage.colCalls")}</th>
              <th className="px-3.5 py-2.5 text-right font-medium">{t("usage.colSuccessRate")}</th>
              <th className="px-3.5 py-2.5 text-right font-medium">{t("usage.colMutations")}</th>
              <th className="px-3.5 py-2.5 text-right font-medium">{t("usage.colDesktopAsk")}</th>
              <th className="px-3.5 py-2.5 font-medium">{t("usage.colTopError")}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-divider">
            {store.usage_stats.map((row) => (
              <tr key={row.client_label} className="hover:bg-surface-hover">
                <td className="px-3.5 py-2.5 font-medium text-foreground">{row.client_label}</td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">{row.total_calls}</td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-positive">{row.success_rate}%</td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums">{row.mutations}</td>
                <td className="px-3.5 py-2.5 text-right font-mono tabular-nums text-muted-foreground">{row.desktop_ask_approvals}</td>
                <td className="px-3.5 py-2.5">
                  <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    {row.top_failure_code}
                  </code>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
