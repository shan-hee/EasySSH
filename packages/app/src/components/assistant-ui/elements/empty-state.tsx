"use client"

import type { ComponentProps } from "react"
import { cn } from "@/lib/utils"

export function EmptyState({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-state"
      className={cn("flex w-full max-w-md flex-col items-center gap-7", className)}
      {...props}
    />
  )
}

export function EmptyStateGreeting({ className, ...props }: ComponentProps<"h2">) {
  return (
    <h2
      data-slot="empty-state-greeting"
      className={cn(
        "text-center text-xl font-medium leading-snug",
        className
      )}
      {...props}
    />
  )
}

export function EmptyStateSuggestions({ className, ...props }: ComponentProps<"div">) {
  return (
    <div
      data-slot="empty-state-suggestions"
      className={cn("flex flex-wrap justify-center gap-2", className)}
      {...props}
    />
  )
}

export function EmptyStateSuggestion({
  className,
  ...props
}: ComponentProps<"button">) {
  return (
    <button
      type="button"
      data-slot="empty-state-suggestion"
      className={cn(
        "min-h-8 rounded-md px-2.5 py-1.5 text-[13px] text-muted-foreground outline-none transition-colors hover:bg-surface-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-10 motion-reduce:transition-none",
        className
      )}
      {...props}
    />
  )
}
