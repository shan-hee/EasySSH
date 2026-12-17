import { useTranslation } from "react-i18next"
import { SidebarGroup, SidebarGroupContent, SidebarGroupLabel } from "@easyssh/app/components/ui/sidebar"
import { QuickAccessSearch } from "./quick-access-search"

export function QuickAccess() {
  const { t } = useTranslation("dashboard")

  return (
    <SidebarGroup className="shrink-0">
      <SidebarGroupLabel className="h-8">{t("quickAccessLabel")}</SidebarGroupLabel>
      <SidebarGroupContent className="pb-2 group-data-[collapsible=icon]:pb-0">
        <QuickAccessSearch />
      </SidebarGroupContent>
    </SidebarGroup>
  )
}
