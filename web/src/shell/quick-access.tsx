import { SidebarGroup } from "@easyssh/app/components/ui/sidebar"
import { QuickAccessSearch } from "./quick-access-search"

export function QuickAccess() {
  return (
    <SidebarGroup className="shrink-0 pb-1">
      <QuickAccessSearch />
    </SidebarGroup>
  )
}
