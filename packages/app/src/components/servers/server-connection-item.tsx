import type { ReactNode } from "react"
import { Server as ServerIcon } from "lucide-react"
import type { Server } from "@/lib/server-types"
import { getServerIdentity } from "@/lib/server-utils"
import { cn } from "@/lib/utils"

export const SERVER_GRID_CLASSNAME = "grid grid-cols-[repeat(auto-fill,minmax(min(100%,20rem),1fr))] gap-2.5 xl:gap-3"

export function getServerItemClassName(viewMode: "grid" | "list", sortable = true) {
  return cn(
    "server-connection-item relative min-w-0 text-foreground outline-none motion-safe:transition-[background-color,border-color,box-shadow] motion-safe:duration-200 focus-visible:ring-2 focus-visible:ring-ring",
    sortable && "cursor-grab active:cursor-grabbing",
    viewMode === "grid"
      ? "grid min-h-[72px] grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-3 rounded-lg border border-divider p-3 hover:bg-surface-hover focus-within:bg-surface-hover"
      : "grid min-h-13 grid-cols-[auto_minmax(0,1fr)] items-start gap-2 rounded-md px-2.5 py-2 hover:bg-surface-hover focus-within:bg-surface-hover sm:flex sm:items-center sm:gap-3",
  )
}

/** 展示连接身份，不依赖账户、凭据或服务器管理接口。 */
export function ServerConnectionSummary({
  server,
  icon = <ServerIcon className="size-5 text-muted-foreground" />,
}: {
  server: Pick<Server, "name" | "host" | "port" | "username"> & Partial<Pick<Server, "id" | "status" | "tags">>
  icon?: ReactNode
}) {
  const { label, address, hasDistinctName } = getServerIdentity(server)
  return (
    <>
      <span aria-hidden="true" className="grid size-6 shrink-0 place-items-center">{icon}</span>
      <span className="grid min-w-0 content-center gap-0.5">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className={cn("block truncate text-sm font-medium leading-5", !hasDistinctName && "font-mono text-[13px]")} title={label}>
            {label}
          </span>
        </span>
        {hasDistinctName && (
          <span className="block truncate font-mono text-xs leading-4 text-muted-foreground dark:text-detail-foreground" title={address}>
            {address}
          </span>
        )}
      </span>
    </>
  )
}
