import type { ReactNode } from "react"
import { RefreshCw } from "lucide-react"
import { useTranslation } from "react-i18next"
import { Button } from "@/components/ui/button"

// Pages own the query. The toolbar only arranges its filters, actions and refresh.
export function DataTableToolbar({ filterSlot, onRefresh, isRefreshing, children }: {
  filterSlot: ReactNode
  onRefresh: () => void
  isRefreshing: boolean
  children?: ReactNode
}) {
  const { t } = useTranslation("common")
  return (
    <div className="scrollbar-custom flex min-h-0 flex-wrap items-center gap-2 overflow-y-auto overscroll-contain border-b bg-background p-3">
      <div className="flex min-w-0 flex-auto flex-wrap items-center gap-2">{filterSlot}</div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {children}
        <Button variant="outline" size="icon-sm" aria-label={t("tableRefresh")} title={t("tableRefresh")}
          onClick={onRefresh} disabled={isRefreshing}>
          <RefreshCw className={isRefreshing ? "motion-safe:animate-spin" : undefined} />
        </Button>
      </div>
    </div>
  )
}
