import type { PropsWithChildren } from "react"
import { cn } from "@/lib/utils"

interface ViewportWorkspaceTransitionProps {
  className?: string
  animate?: boolean
}

export function ViewportWorkspaceTransition({
  children,
  className,
  animate = true,
}: PropsWithChildren<ViewportWorkspaceTransitionProps>) {
  return (
    // Keep the workspace visible by default; entry animation must not leave it at opacity: 0.
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden",
        animate && "animate-overlay-content-in [animation-duration:var(--motion-duration-page)] motion-reduce:animate-none",
        className,
      )}
    >
      {children}
    </div>
  )
}
