import * as React from "react"
import { ChevronsUpDown, LogOut, Settings } from "lucide-react"
import { useTranslation } from "react-i18next"
import { toast } from "sonner"
import { SmartAvatar } from "@easyssh/app/components/ui/smart-avatar"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@easyssh/app/components/ui/dropdown-menu"
import {
  SidebarMenu,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@easyssh/app/components/ui/sidebar"
import { useClientAuth } from "@easyssh/app/components/client-auth-provider"

/** 侧边栏底部的所有者账户：账户设置与登出。 */
export const NavUser = React.memo(function NavUser() {
  const { isMobile } = useSidebar()
  const { user, logout } = useClientAuth()
  const { t: tCommon } = useTranslation("common")
  const handleLogout = React.useCallback(async () => {
    try {
      await logout()
    } catch {
      toast.error(tCommon("logoutFailed"))
    }
  }, [logout, tCommon])

  if (!user) return null

  const avatar = (
    <SmartAvatar
      className="size-8 rounded-lg dark:[&_img]:brightness-90"
      src={user.avatar || undefined}
      displayName={user.username}
      username={user.username}
      email={user.email}
    />
  )
  const identity = (
    <div className="grid min-w-0 flex-1 text-left text-sm leading-tight">
      <span className="truncate font-medium">{user.username}</span>
      <span className="truncate text-xs text-muted-foreground" title={user.email}>{user.email}</span>
    </div>
  )

  return (
    <SidebarMenu>
      <SidebarMenuItem>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <SidebarMenuButton
              size="lg"
              aria-label={`${user.username} · ${tCommon("accountSettings")}`}
              className="gap-1.5 px-1.5 data-[state=open]:bg-sidebar-accent data-[state=open]:text-sidebar-accent-foreground"
            >
              {avatar}
              {identity}
              <ChevronsUpDown className="ml-auto size-3.5 opacity-70" />
            </SidebarMenuButton>
          </DropdownMenuTrigger>
          <DropdownMenuContent
            className="w-(--radix-dropdown-menu-trigger-width) min-w-56 rounded-lg"
            side={isMobile ? "bottom" : "right"}
            align="end"
            sideOffset={4}
          >
            <DropdownMenuLabel className="p-0 font-normal">
              <div className="flex items-center gap-2 px-1 py-1.5 text-left text-sm">
                {avatar}
                {identity}
              </div>
            </DropdownMenuLabel>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => window.dispatchEvent(new CustomEvent("easyssh:open-account-settings"))}>
              <Settings />
              {tCommon("accountSettings")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            <DropdownMenuItem onClick={handleLogout} className="text-negative focus:text-negative">
              <LogOut />
              {tCommon("logout")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </SidebarMenuItem>
    </SidebarMenu>
  )
})
