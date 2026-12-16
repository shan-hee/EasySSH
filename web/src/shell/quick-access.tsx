import { SidebarGroup } from "@easyssh/app/components/ui/sidebar"
import { QuickAccessSearch } from "./quick-access-search"

export function QuickAccess() {
  return (
    <SidebarGroup className="shrink-0 py-0 group-data-[collapsible=icon]:py-0">
      <QuickAccessSearch />
    </SidebarGroup>
  )
}
