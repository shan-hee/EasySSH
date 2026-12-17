import * as React from "react"
import { ChevronRight } from "lucide-react"

import { cn } from "@/lib/utils"

export interface DisclosureProps extends Omit<React.ComponentProps<"details">, "children"> {
  summary: React.ReactNode
  summaryClassName?: string
  contentClassName?: string
  children: React.ReactNode
}

/**
 * 统一折叠披露原语：保留原生 details 可访问性与浏览器页内查找展开能力，同时用 Lucide Chevron 替代原生黑三角。
 */
export function Disclosure({
  summary,
  className,
  summaryClassName,
  contentClassName,
  children,
  ...props
}: DisclosureProps) {
  return (
    <details
      data-slot="disclosure"
      className={cn("group/disclosure", className)}
      {...props}
    >
      <summary
        className={cn(
          "flex cursor-pointer list-none items-center gap-1.5 select-none rounded-md text-xs font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-2 focus-visible:outline-ring [&::-webkit-details-marker]:hidden",
          summaryClassName,
        )}
      >
        <ChevronRight
          aria-hidden="true"
          className="size-3.5 shrink-0 text-muted-foreground transition-transform duration-150 group-open/disclosure:rotate-90"
        />
        <span className="min-w-0 flex-1">{summary}</span>
      </summary>
      <div className={cn("mt-2", contentClassName)}>{children}</div>
    </details>
  )
}
