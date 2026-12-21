import type { ReactNode } from "react"
import { useTranslation } from "react-i18next"
import { RefreshButton } from "@/components/ui/refresh-button"

// Pages own the query. The toolbar only arranges its filters, actions and refresh.
export function DataTableToolbar({ filterSlot, onRefresh, children }: {
  filterSlot: ReactNode
  onRefresh: () => Promise<unknown>
  children?: ReactNode
}) {
  const { t } = useTranslation("common")
  return (
    <div className="scrollbar-custom flex min-h-0 flex-wrap items-center gap-2 overflow-y-auto overscroll-contain px-0.5 pt-1 pb-3">
      <div className="flex min-w-0 flex-auto flex-wrap items-center gap-2">{filterSlot}</div>
      <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-2">
        {children}
        <RefreshButton label={t("tableRefresh")} onRefresh={onRefresh} />
      </div>
    </div>
  )
}
